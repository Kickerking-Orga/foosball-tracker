import {swapSides, type Calibration} from './calibration';
import {luminance, type FrameData, type Rgb} from './color';
import {findBall, type BallNet} from './ball-net';
import {CounterReader} from './bead-counter';
import type {Detail} from './detail';
import {FrameAnalyzer, outsideView, type FrameResult, type TableProjection} from './frame-analyzer';
import {distance, insideConvexPolygon, type Point} from './geometry';
import {GripWatch, type GripNet} from './grip-net';
import {HiddenBall, type HiddenNet} from './hidden-ball';
import type {LaneOptions} from './lanes';
import type {TableProfile, Team} from './table';
import {locateTable, MAX_DISAGREEMENT, shrink, type TableNet} from './table-net';

/** Width of the reference pictures. Twice as many pixels recognise a camera no better. */
const WIDTH = 80;
/** How alike two pictures from the same camera are at least (1 = the same picture). */
const SAME_CAMERA = 0.5;
/** A picture that is less alike than this and shows no whole table comes from elsewhere. */
const COVERED_CAMERA = 0.25;
/** A picture is stored only if it stands still, not during a fade or a pan. */
const STANDS_STILL = 0.6;
/** Pictures are compared at this interval (s). The first one that differs may be a passing arm. */
const INTERVAL = 0.2;
/** A new camera is stored if its table is still in the same place after this time (s). */
const CONFIRM_AFTER = 0.5;
/** The network is asked again about much the same picture after this time (s). */
const ASK_AGAIN = 2;
/** After a longer gap the video was skipped. There is no previous picture to wait for. */
const MAX_GAP = 1;
/** A calibration by hand or from an older version may miss the found table by this (widths). */
const UNVERIFIED_ERROR = 0.04;
/**
 * Broadcasts repeat a goal from another camera, usually in slow motion. Shots and goals of the same
 * team within this time (s) after a goal seen by another camera belong to the repeat.
 */
const REPEATED_GOAL = 12;
/** The camera shown least recently and the oldest picture of a camera are dropped beyond this. */
const [MAX_VIEWS, MAX_PICTURES] = [12, 6];
/** The ball network says the ball is there, or the other one that it is most likely there. */
const [SEEN, LIKELY] = [0.5, 0.5];
/** Looks of the ball network per picture. One look covers the places closer than this (mm). */
const [LOOKS, LOOK_RADIUS] = [3, 80];
const WORTH_A_LOOK = 0.03;
/** Where nobody supposed the ball, the network has to be this sure in so many pictures in a row. */
const [SURE, CONFIRMED] = [0.9, 2];
/** A place this close to the last one is the same ball (mm). */
const SAME_BALL = 50;
/** Check a measurement every fifth picture. While searching elsewhere, recheck every eighth. */
const [REVIEW_INTERVAL, RECHECK_INTERVAL] = [5, 8];
/** Start a fresh review when the ball moves this far (mm) between measurements. */
const REVIEW_MOVE = 70;
/**
 * The network confirms at least four of five places measured by the right ball colour, but at most
 * one of four by a wrong one. Below this share, as a mean over about ten places, the colour is wrong.
 */
const [COLOR_TRUST, COLOR_PLACES] = [1 / 3, 10];
/** Don't draw another position within this distance (mm) of the measurement. */
const ALTERNATIVE_DISTANCE = 60;
/** Rejected so many times without moving further than this (mm), it is something else. */
const [GHOST_MISSES, GHOST_MOVE] = [4, 30];
/** Distance between two looks in turns over the field (mm). */
const LOOK_STEP = 170;
/** The mean time per picture covers about this many pictures. */
const PACE_PICTURES = 50;
/** The surroundings of the table differ between two cameras above it, too. */
const MARGIN = 1.2;

/** Brightness edges of a small picture. Unlike the brightness itself they stay when it is dimmed. */
class Picture {
  readonly height: number;
  private readonly x: Float32Array;
  private readonly y: Float32Array;

  constructor(frame: FrameData) {
    const height = (this.height = Math.round((WIDTH * frame.height) / frame.width));
    const small = shrink(frame, WIDTH, height);
    const grey = Float32Array.from({length: WIDTH * height}, (_, i) =>
      luminance(small[i * 3]!, small[i * 3 + 1]!, small[i * 3 + 2]!),
    );
    this.x = grey.map((_, i) => (i % WIDTH && (i + 1) % WIDTH ? grey[i + 1]! - grey[i - 1]! : 0));
    this.y = grey.map((_, i) =>
      i >= WIDTH && i < grey.length - WIDTH ? grey[i + WIDTH]! - grey[i - WIDTH]! : 0,
    );
  }

  /** Correlation of the edges at these cells, or in the whole picture. */
  likeness(other: Picture, cells: Iterable<number> = this.x.keys()): number {
    let [both, own, others] = [0, 0, 0];
    for (const i of cells) {
      both += this.x[i]! * other.x[i]! + this.y[i]! * other.y[i]!;
      own += this.x[i]! ** 2 + this.y[i]! ** 2;
      others += other.x[i]! ** 2 + other.y[i]! ** 2;
    }
    return both / (Math.sqrt(own * others) + 1e-3);
  }
}

/** The cells of a picture on and closely around the table. */
function tableCells({corners}: Calibration, height: number): number[] {
  const middle = {
    x: corners.reduce((sum, p) => sum + p.x, 0) / corners.length,
    y: corners.reduce((sum, p) => sum + p.y, 0) / corners.length,
  };
  const outline = corners.map(({x, y}) => ({
    x: middle.x + (x - middle.x) * MARGIN,
    y: middle.y + (y - middle.y) * MARGIN,
  }));
  return Array.from({length: WIDTH * height}, (_, i) => i).filter((i) =>
    insideConvexPolygon(outline, {
      x: ((i % WIDTH) + 0.5) / WIDTH,
      y: (Math.floor(i / WIDTH) + 0.5) / height,
    }),
  );
}

/** Mean distance of the two tables in picture widths, whichever goal they start at. */
function apart(a: Calibration, b: Calibration, aspect: number): number {
  const mean = (p: readonly Point[], q: readonly Point[]) =>
    p.reduce(
      (sum, {x, y}, i) => sum + distance({x, y: y / aspect}, {x: q[i]!.x, y: q[i]!.y / aspect}),
      0,
    ) / p.length;
  const both = (turn: (points: readonly Point[]) => readonly Point[]) =>
    a.rodEnds && b.rodEnds
      ? (mean(turn(a.corners), b.corners) + mean(turn(a.rodEnds), b.rodEnds)) / 2
      : mean(turn(a.corners), b.corners);
  return Math.min(
    both((p) => p),
    both(swapSides),
  );
}

/** Small networks that fill in what the analysis does not see. Each of them may be missing. */
export interface Helpers {
  hidden?: HiddenNet;
  ball?: BallNet;
  grip?: GripNet;
}

interface View {
  readonly id: number;
  readonly calibration: Calibration;
  readonly analyzer: FrameAnalyzer;
  readonly hidden: HiddenBall;
  /** The ball colour, also while the detector has lost it. */
  color?: Rgb;
  /** Share of the places measured by the ball colour that the ball network confirms. */
  colorTrust: number;
  /** Where the network found the table. A calibration by hand may differ a little from it. */
  read: Calibration | null;
  /** The table under different light. None while a loaded calibration has not been verified. */
  readonly pictures: {picture: Picture; cells: readonly number[]}[];
}

/**
 * The frame analysis for recordings with several fixed cameras, such as streams of tournaments.
 * It remembers the calibration of every camera with a reference picture. After a cut it compares
 * the new picture with them first, which takes a fraction of a millisecond, and only asks the
 * network about a camera it has not seen yet. While no whole table is on air, frames count as
 * `outsideView`. Without the network it works like a FrameAnalyzer for the one calibration.
 */
export class CameraAnalyzer {
  /** The calibrated camera, then the others with the one shown last at the end. */
  private views: [View, ...View[]];
  private readonly aspect: number;
  /** On air right now. Null if the table cannot be used. */
  private current: View | null;
  private nextId = 1;
  private lastLook: number | null = null;
  private pace = 0;
  private readonly counters: CounterReader | null;
  private readonly grips: GripWatch;
  private differs = 0;
  private lastGoal: {team: Team; time: number; view: View} | null = null;
  private asked: {picture: Picture; time: number} | null = null;
  /** Places all over the field for the ball network, and whose turn it is. */
  private readonly field: readonly Point[];
  private turn = 0;
  /** Measurements can be reviewed without changing the track used by the game. */
  private reviewTime = 0;
  private reviewed: Point | null = null;
  private misses = 0;
  /** Where the network first missed the measured ball. */
  private doubted: Point | null = null;
  /** The last place that counted for the colour. A ball at rest there counts once. */
  private counted: Point | null = null;
  private reviewFrame = 0;
  /** Where the ball network saw the ball in the last picture, and in how many before. */
  private sight: {p: Point; hits: number; alternative: boolean} | null = null;
  /** Found once. Becomes a view as soon as a second picture confirms it. */
  private candidate: {view: View; read: Calibration; picture: Picture; time: number} | null = null;

  constructor(
    private readonly profile: TableProfile,
    base: Calibration,
    private readonly width: number,
    private readonly height: number,
    private readonly options: LaneOptions,
    /** Null as long as it loads. */
    private readonly net: () => TableNet | null,
    /** Those that may run at this mean time per picture (ms). */
    private readonly helpers: (pace: number) => Helpers = () => ({}),
  ) {
    this.aspect = width / height;
    this.counters = profile.counter ? new CounterReader(profile.counter, profile) : null;
    this.grips = new GripWatch(profile);
    const middles = (size: number) => {
      const count = Math.ceil(size / LOOK_STEP);
      return Array.from({length: count}, (_, i) => ((i + 0.5) * size) / count);
    };
    this.field = middles(profile.length).flatMap((x) =>
      middles(profile.width).map((y) => ({x, y})),
    );
    this.current = {...this.view(base, 0), read: null};
    this.views = [this.current];
  }

  /** Camera of the last analysed frame. */
  get camera(): TableProjection {
    return (this.current ?? this.views[0]).analyzer.camera;
  }

  /** Whether the next picture should also come in its original resolution, for the score counters. */
  wantsDetail(time: number): boolean {
    return !!this.counters?.due(time);
  }

  /** @param detail the same picture in its original resolution */
  async process(
    frame: FrameData,
    time: number,
    measure = false,
    detail?: Detail,
  ): Promise<FrameResult> {
    const started = performance.now();
    const before = this.current;
    if (before && (time < this.reviewTime || time - this.reviewTime > MAX_GAP)) {
      this.resetReview();
      this.sight = null;
    }
    this.reviewTime = time;
    const last = this.lastLook;
    if (
      last === null ||
      time < last ||
      time - last >= INTERVAL ||
      // A paused picture is shown again and again. It cannot be a passing arm.
      (time === last && this.differs)
    )
      await this.look(frame, time);
    // The first frame of another camera must not continue the movement seen by the last one.
    if (!this.current || (before && before !== this.current))
      return outsideView(this.profile, time);
    const {id, calibration, analyzer} = this.current;
    const result = analyzer.process(frame, time, measure);
    if (result.event?.rod && this.repeated(result.event.rod.team, time)) result.event = null;
    if (result.goal && this.repeated(result.goal, time)) result.goal = null;
    if (!calibration.ballColor) this.current.color = result.detectedColor ?? this.current.color;
    const nets = this.helpers(this.pace);
    if (result.goal && nets.ball && (await this.inPlay(nets.ball, this.current, frame)))
      result.goal = null;
    if (nets.grip) await this.grips.observe(nets.grip, frame, analyzer.camera, result);
    const style = result.event?.style;
    if (style?.pinned) style.pin ??= this.grips.before(result.event!);
    result.guess = await this.search(this.current, nets, result, frame);
    if (detail && this.wantsDetail(time) && !result.outsideView)
      result.counter = this.counters!.read(detail, frame, analyzer.camera, id, time);
    this.pace += (performance.now() - started - this.pace) / PACE_PICTURES;
    if (result.goal) this.lastGoal = {team: result.goal, time, view: this.current};
    return id ? {...result, view: {id, calibration}} : result;
  }

  /**
   * A ball that vanished on its way to the goal may only be hidden to the measurement. Looks over
   * the whole field at once, which takes about a tenth of a second but happens only at a goal.
   */
  private async inPlay(
    net: BallNet,
    {analyzer, color}: View,
    frame: FrameData,
  ): Promise<boolean> {
    for (const at of this.field) {
      const {p, share} = await findBall(
        net,
        frame,
        analyzer.camera,
        at,
        this.profile.ballDiameter,
        color,
      );
      if (share >= SURE && this.inside(p)) return true;
    }
    return false;
  }

  /** The network also sees balls beyond the field, such as the counters. */
  private inside({x, y}: Point): boolean {
    return Math.min(x, y, this.profile.length - x, this.profile.width - y) >= 5;
  }

  private resetReview(): void {
    this.reviewed = null;
    this.misses = 0;
  }

  /** Check every fifth frame at the measured point. After two misses the
   * field search may suggest another place. Keep checking the original
   * measurement every eighth frame until confirmed or the ball moves. */
  private async doubtful(
    net: BallNet,
    view: View,
    {ball, detectedColor, time}: FrameResult,
    frame: FrameData,
  ): Promise<boolean> {
    const {analyzer, calibration} = view;
    this.reviewFrame++;
    if (!ball) return false;
    if (this.reviewed && distance(ball, this.reviewed) > REVIEW_MOVE) this.resetReview();
    this.reviewed = ball;
    const searching = this.misses >= 2;
    if (this.reviewFrame % (searching ? RECHECK_INTERVAL : REVIEW_INTERVAL)) return searching;
    const found = await findBall(
      net,
      frame,
      analyzer.camera,
      ball,
      this.profile.ballDiameter,
      view.color,
    );
    const confirmed = found.share > SEEN && distance(ball, found.p) < SAME_BALL;
    if (confirmed) this.misses = 0;
    else if (!this.misses++) this.doubted = ball;
    const fresh = !this.counted || distance(ball, this.counted) > REVIEW_MOVE;
    if (view.color && fresh) {
      this.counted = ball;
      view.colorTrust += (Number(confirmed) - view.colorTrust) / COLOR_PLACES;
      if (view.colorTrust < COLOR_TRUST && detectedColor && !calibration.ballColor) {
        analyzer.rejectBallColor();
        view.colorTrust = 1;
        view.color = undefined;
      }
    }
    if (
      this.misses >= GHOST_MISSES &&
      distance(ball, this.doubted!) < GHOST_MOVE &&
      // The network may not know a ball of the chosen colour at all.
      view.colorTrust >= COLOR_TRUST
    ) {
      analyzer.ignore(ball, time);
      this.misses = 0;
    }
    return searching && this.misses >= 2;
  }

  /** Alternative for the display only. Keep the measurement for scoring and statistics. */
  private async search(
    view: View,
    nets: Helpers,
    result: FrameResult,
    frame: FrameData,
  ): Promise<Point | undefined> {
    const {hidden} = view;
    const missing = hidden.observe(result);
    if (!nets.ball || result.goal || result.outsideView) {
      this.resetReview();
      this.sight = null;
    } else if ((await this.doubtful(nets.ball, view, result, frame)) && result.ball) {
      const seen = await this.see(nets.ball, view, [], result, frame);
      return seen && distance(seen, result.ball) > ALTERNATIVE_DISTANCE ? seen : undefined;
    }
    if (result.ball || result.goal || result.outsideView) {
      this.sight = null;
      return;
    }
    const claim = result.estimatedPin || result.coveredBall ? result.tracked : null;
    const guesses =
      missing && nets.hidden && !claim
        ? await hidden.guess(nets.hidden, nets.ball ? LOOKS : 1)
        : [];
    // Edges that look like a covered ball count until the network is sure about another place.
    const supposed = claim
      ? [{at: claim, enough: SURE}]
      : guesses.filter(({share}) => share >= WORTH_A_LOOK).map(({p}) => ({at: p, enough: SEEN}));
    const seen = nets.ball ? await this.see(nets.ball, view, supposed, result, frame) : null;
    if (missing && (seen ?? claim)) hidden.confirm((seen ?? claim)!);
    if (claim) {
      if (seen) result.tracked = seen;
      if (!seen || distance(seen, claim) < SAME_BALL) return;
      // The visible edges were something else.
      result.tracked = null;
      result.estimatedPin = result.coveredBall = false;
    }
    return seen ?? (guesses[0] && guesses[0].share >= LIKELY ? guesses[0].p : undefined);
  }

  /**
   * Looks for the ball where it was just now, then at the supposed places and over the field in
   * turns. `enough` is how sure the network has to be there.
   */
  private async see(
    net: BallNet,
    {analyzer, color}: View,
    supposed: readonly {at: Point; enough: number}[],
    {ball, estimatedPin, coveredBall}: FrameResult,
    frame: FrameData,
  ): Promise<Point | null> {
    // A likely place during an occlusion cannot count as confirmation against a measurement.
    const alternative = !!ball;
    const last = this.sight?.alternative === alternative ? this.sight : null;
    const places = [...supposed];
    if (last) places.unshift({at: last.p, enough: last.hits < CONFIRMED ? SURE : SEEN});
    const looked: Point[] = [];
    let best = {p: {x: 0, y: 0}, share: 0, enough: 0};
    // A covered ball still needs two free looks besides the claim to scan the field in time.
    const local = last || (places.length > 0 && this.turn > 0);
    const maximum = alternative ? 1 : local && !estimatedPin && !coveredBall ? 2 : LOOKS;
    while (looked.length < maximum && best.share < SURE) {
      const {at, enough} = places.shift() ?? {
        at: this.field[this.turn++ % this.field.length]!,
        enough: SURE,
      };
      if (looked.some((q) => distance(at, q) < LOOK_RADIUS)) continue;
      looked.push(at);
      const found = await findBall(
        net,
        frame,
        analyzer.camera,
        at,
        this.profile.ballDiameter,
        color,
      );
      if (!this.inside(found.p)) continue;
      if (found.share >= Math.max(enough, best.share)) best = {...found, enough};
    }
    const {p, share, enough} = best;
    if (share) analyzer.heed(p);
    if (!share) this.sight = null;
    else if (enough === SEEN) this.sight = {p, alternative, hits: CONFIRMED};
    else
      this.sight = {
        p,
        alternative,
        hits: last && distance(last.p, p) < SAME_BALL ? last.hits + 1 : 1,
      };
    return this.sight && this.sight.hits >= CONFIRMED ? p : null;
  }

  /** Another camera has just shown a goal of this team, so this is the same one again. */
  private repeated(team: Team, time: number): boolean {
    const goal = this.lastGoal;
    const since = goal ? time - goal.time : Infinity;
    return goal?.team === team && goal.view !== this.current && since > 0 && since < REPEATED_GOAL;
  }

  private view(calibration: Calibration, id = this.nextId++): View {
    const {profile, width, height, options} = this;
    const analyzer = new FrameAnalyzer(profile, calibration, width, height, options);
    return {
      id,
      calibration,
      analyzer,
      hidden: new HiddenBall(profile),
      color: calibration.ballColor,
      colorTrust: 1,
      read: calibration,
      pictures: [],
    };
  }

  private show(view: View | null): void {
    if (this.current !== view) {
      this.sight = null;
      this.resetReview();
    }
    this.differs = 0;
    this.current = view;
    const [base, ...others] = this.views;
    // Without a picture it is not confirmed yet.
    if (view?.id && view.pictures.length)
      this.views = [base, ...others.filter((v) => v !== view).slice(2 - MAX_VIEWS), view];
  }

  private likeness({pictures}: View, picture: Picture): number {
    return Math.max(0, ...pictures.map((p) => p.picture.likeness(picture, p.cells)));
  }

  private async look(frame: FrameData, time: number): Promise<void> {
    const last = this.lastLook;
    const skipped = last === null || time <= last || time - last > MAX_GAP;
    this.lastLook = time;
    const picture = new Picture(frame);
    const now = this.current ? this.likeness(this.current, picture) : 0;
    if (now >= SAME_CAMERA) {
      this.differs = 0;
      this.candidate = null;
      return;
    }
    if (skipped) this.candidate = null;
    else if (++this.differs < 2 && this.current?.pictures.length) return;
    const [known] = this.views
      .map((view) => ({view, value: this.likeness(view, picture)}))
      .sort((a, b) => b.value - a.value);
    if (known!.value >= SAME_CAMERA) {
      this.candidate = null;
      return this.show(known!.view);
    }
    await this.ask(frame, picture, time, now, skipped);
  }

  private async ask(
    frame: FrameData,
    picture: Picture,
    time: number,
    likeness: number,
    skipped: boolean,
  ): Promise<void> {
    if (this.candidate) {
      if (time - this.candidate.time < CONFIRM_AFTER) return;
    } else if (
      !skipped &&
      this.asked &&
      time - this.asked.time < ASK_AGAIN &&
      this.asked.picture.likeness(picture) >= SAME_CAMERA
    )
      return;
    const net = this.net();
    if (!net) return;
    this.asked = {picture, time};
    const [base] = this.views;
    const {candidate} = this;
    this.candidate = null;
    const located = await locateTable(net, frame, this.profile, base.calibration);
    if (located.state !== 'found') {
      // The network may not be able to read a picture that was calibrated by hand.
      if (!base.pictures.length) this.show(base);
      // Somebody may bend over the table.
      else if (likeness < COVERED_CAMERA) this.show(null);
      return;
    }
    const read = located.calibration;
    const known =
      this.views.find((v) => v.read && apart(v.read, read, this.aspect) <= MAX_DISAGREEMENT) ??
      (!base.read && apart(base.calibration, read, this.aspect) <= UNVERIFIED_ERROR ? base : null);
    const confirmed =
      candidate &&
      apart(candidate.read, read, this.aspect) <= MAX_DISAGREEMENT &&
      candidate.picture.likeness(picture, tableCells(read, picture.height)) >= STANDS_STILL;
    const view = known ?? (confirmed ? candidate.view : this.view(read));
    if (confirmed) {
      view.read ??= read;
      view.pictures.push({picture, cells: tableCells(read, picture.height)});
      if (view.pictures.length > MAX_PICTURES) view.pictures.shift();
    } else this.candidate = {view, read, picture, time};
    // A paused picture has to do with one reading. While playing, half a second more is no loss.
    if (known || confirmed || skipped) this.show(view);
    else this.show(null);
  }
}
