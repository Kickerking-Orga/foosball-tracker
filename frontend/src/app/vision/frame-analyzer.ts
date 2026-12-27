import {BallDetector, DEFAULT_BALL_OPTIONS} from './ball-detector';
import {BallTransit} from './ball-transit';
import {ShaftRelease} from './shaft-release';
import {ShaftBall} from './shaft-ball';
import {CoveredTrack} from './covered-track';
import {PigmentPin} from './pigment-pin';
import {OccludedBall} from './occluded-ball';
import {ExposureShot} from './exposure-shot';
import {GoalFlight} from './goal-flight';
import {OverRail} from './over-rail';
import {GoalPassage} from './goal-passage';
import {BallTracker} from './ball-tracker';
import {rodEndPoints, tableCorners, type Calibration} from './calibration';
import {colorDistance, sampleColor, type FrameData, type Rgb} from './color';
import {FigureLocator, type RodObservation} from './figure-detector';
import {
  applyHomography,
  computeHomography,
  convexHull,
  distance,
  insideConvexPolygon,
  interpolateHomography,
  invertMat3,
  type Mat3,
  type Point,
} from './geometry';
import {
  DEFAULT_LANE_OPTIONS,
  alignedRod,
  findLanes,
  straightShotGaps,
  type LaneAnalysis,
  type LaneOptions,
} from './lanes';
import {floorCorners} from './rod-calibration';
import {findBestPositions, type PositionAnalysis} from './positions';
import {DEFAULT_SHOT_OPTIONS, ShotDetector, type ShotEvent} from './shot-detector';
import type {CounterEvent} from './bead-counter';
import {shotLine, shotStyle, type BallSample} from './shot-style';
import {attackDirection, goalMouth, markingPath, type TableProfile, type Team} from './table';

/** Seconds a ball may be hidden (e.g. by a figure) while lanes are still shown. */
const LANE_MAX_LOST_TIME = 0.2;
/**
 * mm/s; for a slow ball, prefer the last confirmed position over drifting during a short occlusion.
 */
const RESTING_SPEED = 500;
/** Printed lines are masked this much wider than drawn, for calibration errors (mm). */
const FIELD_LINE_TOLERANCE = 10;
/** Something that only looks like the ball is ignored this far around (mm) and this long (s). */
const [IGNORED_RADIUS, IGNORE_TIME] = [25, 5];
/** A ball that vanishes this close to a goal line, inside the mouth, is a goal ... */
const GOAL_ZONE = 70;
/** ... once it has stayed away this long (s) ... */
const GOAL_CONFIRM = 0.4;
/** A sparse stream needs a few extra images to rule out a rebound. */
const MAX_GOAL_CONFIRM = 0.6;
const GOAL_CHECK_FRAMES = 18;
/** ... and was moving towards the goal (mm/s), so a ball hidden by the goalie is not a goal. */
const GOAL_MIN_SPEED = 400;
/**
 * A fast ball is last seen further from the goal line: it counts if it reaches the line within
 * this time at its speed (s), crossing it inside the mouth.
 */
const GOAL_LOOKAHEAD = 0.06;
/** Two detections further apart are not used for the ball's raw velocity (s). */
const VELOCITY_GAP = 0.1;
/** Seconds a rod that cannot be seen keeps its last known position. */
const ROD_MEMORY_SECONDS = 5;
/** How far beyond the side walls rods are masked (mm). */
const ROD_BEYOND_WALL = 250;
/** Extra masked image pixels on each side of a rod, for calibration offsets and highlights. */
const ROD_MARGIN = 1;
/** mm/s; a faster ball is in flight and not controlled by any rod. */
export const LANE_MAX_BALL_SPEED = 2000;
/** Ball positions kept for classifying shots (s). */
const HISTORY_SECONDS = 2;
/** When measuring the table, rods are searched this far beyond their configured stroke (mm). */
const MEASURE_MARGIN = 60;
/** A longer gap between two frames means the video jumped (or the tab slept): start afresh (s). */
const MAX_FRAME_GAP = 1;
/** The search for better ball positions is costly; its result is reused this long (s). */
const POSITIONS_INTERVAL = 0.1;

export interface FrameResult {
  time: number;
  /** Calibrated playing surface is absent in this shot. */
  outsideView?: boolean;
  /** Set while another camera than the calibrated one is on air. Its number tells them apart. */
  view?: {id: number; calibration: Calibration};
  detectedColor?: Rgb;
  /** Raw detection in table mm. */
  ball: Point | null;
  /** Smoothed or estimated ball position in table mm; not a new measurement when `ball` is null. */
  tracked: Point | null;
  /** Tactical estimate from partial edges on either side of a figure or its shaft. */
  estimatedPin?: boolean;
  /** Inferred continuation behind a rod, separate from a measured ball or a front pin. */
  coveredBall?: boolean;
  /** Fallback or correction of a doubtful measurement. For the display only, never a measurement. */
  guess?: Point;
  /** A score counter shows a new number. */
  counter?: CounterEvent | null;
  /** A display-only reconstruction must never contribute to possession or a block. */
  reconstructed?: boolean;
  /** First motion streak of a newly confirmed departure, for the display buffer only. */
  departure?: BallSample;
  /** Index and signed head rotation in quarter-turns for a foot touching a held ball. */
  holding?: {rod: number; tilt: number};
  /** mm/s from the tracker. */
  speed: number;
  rods: RodObservation[];
  lanes: LaneAnalysis | null;
  /** Where the figure at the ball could carry it for wider gaps. */
  positions: PositionAnalysis | null;
  /** A straight shot from where the ball lies now would go in. */
  straightOpen: boolean;
  /** Figure centres per rod, each figure placed on its own (only while measuring the table). */
  measured: (number[] | null)[] | null;
  event: ShotEvent | null;
  /** Team that just scored, set in the frame the goal is recognised. */
  goal: Team | null;
}

/** The result of a picture that does not show the calibrated table. */
export function outsideView(
  profile: TableProfile,
  time: number,
  goal: Team | null = null,
): FrameResult {
  return {
    time,
    ball: null,
    tracked: null,
    speed: 0,
    goal,
    event: null,
    rods: profile.rods.map((rod) => ({
      rod,
      figures: rod.figures,
      seen: rod.figures.map(() => false),
    })),
    positions: null,
    lanes: null,
    straightOpen: false,
    measured: null,
    outsideView: true,
  };
}

/**
 * Projections between table mm and frame pixels for one processing resolution, for three
 * planes: the playing field, the ball centres (one radius above) and the rod axes.
 * Filmed from an angle, mapping the ball centre with the field plane would misplace it by
 * up to a few centimetres; without calibrated rod ends all planes fall back to the field.
 */
export class TableProjection {
  readonly fieldToImage: Mat3;
  readonly imageToField: Mat3;
  readonly rodsToImage: Mat3;
  readonly ballsToImage: Mat3;
  readonly imageToBalls: Mat3;
  private readonly rodHeight: number;

  constructor(
    profile: TableProfile,
    calibration: Calibration,
    readonly width: number,
    readonly height: number,
    /** Trust the corners as marked, even if the cabinet hides the real edge of the field. */
    asMarked = false,
  ) {
    const scale = (p: Point) => ({x: p.x * width, y: p.y * height});
    const {corners, rodEnds} = calibration;
    this.fieldToImage = computeHomography(
      tableCorners(profile),
      (asMarked ? corners : floorCorners(profile, corners, rodEnds, width / height)).map(scale),
    );
    this.imageToField = invertMat3(this.fieldToImage);
    this.rodsToImage =
      rodEnds?.length === 4
        ? computeHomography(rodEndPoints(profile), rodEnds.map(scale))
        : this.fieldToImage;
    this.ballsToImage = interpolateHomography(
      this.fieldToImage,
      this.rodsToImage,
      profile.ballDiameter / 2 / profile.rodHeight,
    );
    this.imageToBalls = invertMat3(this.ballsToImage);
    this.rodHeight = profile.rodHeight;
  }

  toImage(p: Point): Point {
    return applyHomography(this.fieldToImage, p);
  }

  toTable(p: Point): Point {
    return applyHomography(this.imageToField, p);
  }

  rodToImage(p: Point): Point {
    return applyHomography(this.rodsToImage, p);
  }

  /** Image position of a ball centred above table point `p`. */
  ballToImage(p: Point): Point {
    return applyHomography(this.ballsToImage, p);
  }

  /** Table point below a ball whose centre is at image position `p`. */
  ballToTable(p: Point): Point {
    return applyHomography(this.imageToBalls, p);
  }

  /** Image position of a table point at height `z` above the field (any z, by interpolation). */
  toImageAtHeight(p: Point, z: number): Point {
    return applyHomography(
      interpolateHomography(this.fieldToImage, this.rodsToImage, z / this.rodHeight),
      p,
    );
  }

  /**
   * Frame pixels per table mm on the field around a table point. Uses the less foreshortened
   * direction, which matches the image size of round objects such as the ball.
   */
  pixelsPerMm(at: Point): number {
    const p = this.toImage(at);
    return (
      Math.max(
        distance(p, this.toImage({x: at.x + 10, y: at.y})),
        distance(p, this.toImage({x: at.x, y: at.y + 10})),
      ) / 10
    );
  }
}

export class FrameAnalyzer {
  /**
   * The ball is tracked within the marked, visible field: a ball rolling behind the cabinet wall
   * leaves it exactly at the edge. `place` turns these positions into real table positions.
   */
  private readonly projection: TableProjection;
  readonly camera: TableProjection;
  private readonly hiddenEdge: boolean;
  /** The table with its goals where they lie within the marked field. */
  private readonly marked: TableProfile;
  private offTable = 0;
  private previousField: Rgb | null = null;
  private readonly detector: BallDetector;
  private readonly tracker = new BallTracker();
  private readonly shots: ShotDetector;
  private readonly exposure: ExposureShot;
  private readonly flight: GoalFlight;
  private readonly cover: CoveredTrack;
  private readonly release: ShaftRelease;
  private readonly shaft: ShaftBall;
  private lastRim: BallSample | null = null;
  private readonly transit: BallTransit;
  private readonly pigmentPin: PigmentPin;
  private readonly occlusion: OccludedBall;
  private readonly figures: FigureLocator;
  private lastTime: number | null = null;
  private lastBall: {p: Point; v: Point; time: number; interval: number} | null = null;
  private readonly history: BallSample[] = [];
  private lastPositions: {analysis: PositionAnalysis | null; time: number} | null = null;
  private goalArmed = true;
  /** Places where something else looks like the ball, until this time (s). */
  private ignored: {p: Point; until: number}[] = [];
  private rail: OverRail | null = null;
  private passage: GoalPassage | null = null;
  private readonly lastRods = new Map<
    number,
    {
      figures: number[];
      raised: boolean | undefined;
      raisedForward?: boolean;
      tilt?: number;
      time: number;
    }
  >();

  constructor(
    private readonly profile: TableProfile,
    private readonly calibration: Calibration,
    width: number,
    height: number,
    private readonly laneOptions: LaneOptions = DEFAULT_LANE_OPTIONS,
  ) {
    this.projection = new TableProjection(profile, calibration, width, height, true);
    this.camera = new TableProjection(profile, calibration, width, height);
    this.hiddenEdge = this.camera.fieldToImage.some((v, i) => v !== this.projection.fieldToImage[i]);
    const mouth = goalMouth(profile);
    const across = (y: number) =>
      this.projection.ballToTable(this.camera.ballToImage({x: profile.length / 2, y})).y;
    const marked = this.hiddenEdge
      ? {...profile, mouth: {min: across(mouth.min), max: across(mouth.max)}}
      : profile;
    this.marked = marked;
    this.detector = new BallDetector(
      width,
      height,
      this.fieldMask(width, height),
      {
        ...DEFAULT_BALL_OPTIONS,
        ballColor: calibration.ballColor,
        surfaceColor: calibration.surfaceColor,
        emblem: this.emblemMask(width, height),
      },
      this.fieldLinesMask(width, height),
      [calibration.homeColor, calibration.awayColor].filter((c): c is Rgb => !!c),
    );
    this.exposure = new ExposureShot(marked, (p) => this.projection.ballToImage(p));
    this.flight = new GoalFlight(marked, (p) => this.projection.ballToImage(p));
    this.transit = new BallTransit(profile);
    this.cover = new CoveredTrack(profile, this.projection);
    this.release = new ShaftRelease(marked, this.projection);
    this.shaft = new ShaftBall(profile, this.projection);
    this.pigmentPin = new PigmentPin(profile, this.projection, calibration.ballColor);
    this.occlusion = new OccludedBall(profile, this.projection);
    this.shots = new ShotDetector(marked, {...DEFAULT_SHOT_OPTIONS, reach: laneOptions.reach});
    this.figures = new FigureLocator(
      profile,
      (p, z) => this.camera.toImageAtHeight(p, z),
      width,
      height,
    );
  }

  /** The learned ball colour belongs to something else. Another one may be learned instead. */
  rejectBallColor(): void {
    this.detector.rejectColor();
  }

  /**
   * @param time stream time in seconds (real time, already corrected for slow motion)
   * @param measure also place every figure on its own, for measuring the table
   */
  process(frame: FrameData, time: number, measure = false): FrameResult {
    const result = this.analyse(frame, time, measure);
    if (!this.hiddenEdge) return result;
    const {ball, tracked, departure, event} = result;
    const sample = ({p, t}: BallSample) => ({p: this.place(p), t});
    return {
      ...result,
      ball: ball && this.place(ball),
      tracked: tracked && this.place(tracked),
      departure: departure && sample(departure),
      event: event && this.placeEvent(event),
    };
  }

  private placeEvent(event: ShotEvent): ShotEvent {
    const from = this.place(event.from);
    const to = this.place(event.to);
    // A bank shot returns, so its way is measured along the direction it was played in.
    const played = event.heading ?? {x: event.to.x - event.from.x, y: event.to.y - event.from.y};
    const ahead = this.place({x: event.from.x + played.x, y: event.from.y + played.y});
    const heading = {x: ahead.x - from.x, y: ahead.y - from.y};
    const stretch = Math.hypot(heading.x, heading.y) / Math.hypot(played.x, played.y);
    return {
      ...event,
      from,
      to,
      speedKmh: event.speedKmh * (stretch || 1),
      style: event.style && {...event.style, line: shotLine({...event, from, to})},
      heading: event.heading && heading,
      trail: event.trail?.map(({p, t}) => ({p: this.place(p), t})),
    };
  }

  /** Speed on the real table of a ball tracked within the marked field (mm/s). */
  private realSpeed(p: Point, v: Point): number {
    if (!this.hiddenEdge) return Math.hypot(v.x, v.y);
    const step = 0.01;
    return distance(this.place(p), this.place({x: p.x + v.x * step, y: p.y + v.y * step})) / step;
  }

  /** Real table position of a ball tracked within the marked field. */
  private place(p: Point): Point {
    return this.hiddenEdge ? this.camera.ballToTable(this.projection.ballToImage(p)) : p;
  }

  private analyse(frame: FrameData, time: number, measure: boolean): FrameResult {
    // Video rewound or skipped: the background and the tracks no longer fit.
    if (this.lastTime !== null && (time < this.lastTime || time - this.lastTime > MAX_FRAME_GAP)) {
      this.reset();
    }
    const reference = this.calibration.surfaceColor;
    const field = pitchColor(frame, this.profile, this.projection, reference);
    // A broadcast switches to the audience, a player or a different table.
    // Avoid joining the last possession to a highlight in the new picture.
    if (
      !reference &&
      field &&
      this.previousField &&
      colorDistance(field.r, field.g, field.b, this.previousField) > 32
    )
      this.reset();
    if (reference && !field) {
      this.exposure.reset();
      this.release.reset();
      // A passing arm or a single exposure change need not cancel a shot.
      // A cut just before the confirmation deadline can consume the last
      // frame. Finish the timer only if we already observed the entire
      // approach and all but two frames of the rebound window on the table.
      const last = this.lastBall;
      const goal =
        last &&
        this.lastTime !== null &&
        this.lastTime - last.time >= GOAL_CONFIRM - 2 * Math.min(last.interval, 1 / 30)
          ? this.detectGoal(null, null, time, last.interval)
          : null;
      this.pigmentPin.reset();
      if (++this.offTable >= 3 && this.lastTime !== null) this.reset();
      return outsideView(this.profile, time, goal);
    }
    this.offTable = 0;
    this.previousField = field;
    const dt = this.lastTime === null ? 0 : time - this.lastTime;
    this.lastTime = time;

    const prediction = this.tracker.predict(time);
    const predictedTable = prediction && this.onField(prediction) ? prediction : null;
    const predicted = predictedTable ? this.projection.ballToImage(predictedTable) : null;
    const observations = this.detector.detectCandidates(
      frame,
      (x, y) => this.ballRadiusAt(x, y),
      predicted,
    );
    const {
      measurement: ball,
      state,
      restarted,
      launch,
    } = this.tracker.observe(
      observations
        .map((candidate) => ({
          ...this.projection.ballToTable(candidate),
          sizeCost: candidate.sizeCost,
          strong: candidate.strong,
        }))
        .filter(({x, y}) => {
          // A ball centre cannot lie on a wall. Allow for partial occlusion and calibration error.
          const margin = this.profile.ballDiameter * 0.36;
          if (Math.min(x, y, this.profile.length - x, this.profile.width - y) < margin)
            return false;
          if (
            this.ignored.some(({p, until}) => time < until && distance(p, {x, y}) < IGNORED_RADIUS)
          )
            return false;
          // A newly uncovered goal lip or the white base of a post can stay
          // bright for seconds. A ball there needs an observed approach.
          const {length, ballDiameter} = this.profile;
          const mouth = goalMouth(this.marked);
          const depth = Math.min(x, length - x);
          // While an approach is being confirmed, a newly uncovered centre
          // spot, hand or shirt across the table cannot be the rebound.
          // Keep the search on the end that the shot actually reached.
          const last = this.lastBall;
          if (
            last &&
            this.goalArmed &&
            time - last.time <= GOAL_CONFIRM &&
            Math.min(last.p.x, length - last.p.x) < 3.5 * ballDiameter &&
            last.p.y > mouth.min &&
            last.p.y < mouth.max &&
            Math.abs(last.p.x - x) > length / 2 - ballDiameter &&
            (Math.min(last.p.x, length - last.p.x) < ballDiameter / 2 ||
              (Math.abs(last.v.x) > 3000 && last.v.x * (last.p.x - length / 2) > 0))
          )
            return false;
          const postDistance = Math.min(Math.abs(y - mouth.min), Math.abs(y - mouth.max));
          const nearGoal =
            depth < ballDiameter || (depth < 1.5 * ballDiameter && postDistance < ballDiameter);
          return (
            !nearGoal ||
            !!(
              predictedTable &&
              last &&
              time - last.time <= VELOCITY_GAP * 2 &&
              distance(predictedTable, {x, y}) < 2 * this.profile.ballDiameter
            )
          );
        }),
      time,
      dt,
      this.profile,
    );
    const streaks = ball
      ? []
      : this.detector
          .streaks((x, y) => this.ballRadiusAt(x, y))
          .map((p) => ({
            ...this.projection.ballToTable(p),
            coverage: p.area / (Math.PI * this.ballRadiusAt(p.x, p.y) ** 2),
          }));
    if (!this.detector.warmPitch) this.exposure.reset();
    const exposure = this.detector.warmPitch ? this.exposure.observe(frame, ball, time, dt) : null;
    const release = !ball && !this.detector.pigmented ? this.release.missing(frame, time) : null;
    const flight =
      this.flight.observe(
        ball,
        streaks,
        time,
        this.detector.pigmented,
        this.detector.redBall ? frame : undefined,
      ) ??
      exposure ??
      release?.event ??
      null;
    const started = launch ? this.shots.push(launch.p, launch.t) : null;
    if (launch) this.history.push(launch);
    const move =
      restarted && ball
        ? this.shots.startTrack(ball, time)
        : (this.shots.push(ball, time) ?? started);
    if (ball && !restarted) {
      this.history.push({p: ball, t: time});
    }
    while (this.history.length > 0 && time - this.history[0]!.t > HISTORY_SECONDS) {
      this.history.shift();
    }
    const event = move ?? flight;
    if (move && move.kind !== 'move') {
      move.style = shotStyle(move, this.history) ?? undefined;
    }
    if (restarted && ball) {
      this.history.length = 0;
      this.history.push({p: ball, t: time});
    }

    const {homeColor, awayColor} = this.calibration;
    const colors = homeColor && awayColor ? {home: homeColor, away: awayColor} : null;

    const rods = colors ? this.withMemory(this.figures.locate(frame, colors, field), time) : [];
    const measured =
      measure && colors ? this.figures.measure(frame, colors, field, MEASURE_MARGIN) : null;

    if (flight) {
      flight.style =
        flight === release?.event
          ? (shotStyle(flight, this.history) ?? undefined)
          : this.occlusion.style(flight);
      this.passage = null;
      const color = this.calibration.ballColor ?? this.detector.detectedColor;
      this.rail =
        color && this.detector.pigmented
          ? new OverRail(
              frame,
              this.marked,
              flight.to,
              (p) => this.projection.ballToImage(p),
              color,
            )
          : null;
      this.goalArmed = true;
      // A shaft contour is confirmed one frame after its actual exposure.
      const arrival = flight === release?.event ? release.time : time;
      const duration = arrival - flight.time;
      this.lastBall = {
        p: flight.to,
        v: {
          x: (flight.to.x - flight.from.x) / duration,
          y: (flight.to.y - flight.from.y) / duration,
        },
        time: arrival,
        interval: dt,
      };
    }
    const goal = this.detectGoal(frame, ball, time, dt);
    if (goal) {
      this.exposure.reset();
      this.flight.reset();
      this.tracker.reset();
    }

    // A tactical estimate can explain a hold and its release, never cause a shot or goal.
    const currentSpeed = state ? Math.hypot(state.velocity.x, state.velocity.y) : 0;
    const released = !!flight || !!goal || event?.kind === 'shot' || event?.kind === 'pass';
    const continuing = !restarted || (ball && this.occlusion.matches(ball, time));
    if (ball || released) this.transit.reset();
    const search =
      !ball &&
      !released &&
      !this.passage &&
      colors &&
      !this.calibration.ballColor &&
      !this.detector.pigmented;
    // Evaluate the shaft even while the general cover tracker still has
    // a position. Its short acquisition window can expire during a handover.
    const splitRim = search ? this.shaft.estimate(frame, rods, time) : null;
    const visibleRim = splitRim && this.shaft.visibleAt(time);
    if (visibleRim) this.transit.reset();
    const moving = search && !visibleRim ? this.transit.estimate(streaks, time) : null;
    if (ball || released || moving) this.occlusion.reset();
    if (released || moving) this.cover.reset();
    else if (ball && state) this.cover.observe(ball, state.velocity, time, frame);
    // A visible crescent can put the ball behind a raised figure. It
    // cannot establish possession or a starting point for a flight.
    const partial =
      search && !visibleRim && !moving && this.detector.partial
        ? this.projection.ballToTable(this.detector.partial)
        : null;
    const covered =
      moving ?? partial ?? (search && !visibleRim ? this.cover.estimate(frame, rods, time) : null);
    if (ball || moving || released) this.lastRim = null;
    else if (covered) this.lastRim = {p: covered, t: time};
    const lastBall = this.lastBall && time - this.lastBall.time < 0.35 ? this.lastBall.p : null;
    const rim = this.lastRim && time - this.lastRim.t < 0.3 ? this.lastRim.p : null;
    const colored = colors && this.detector.pigmented && !released && !this.passage;
    const slow = continuing && currentSpeed <= RESTING_SPEED;
    if (!colored || (ball && !slow)) this.pigmentPin.reset();
    const colorPin = colored && !ball ? this.pigmentPin.hidden(frame, rods, time, streaks) : null;
    const pin =
      colorPin ??
      (search && !moving && !partial
        ? this.occlusion.estimate(frame, rods, colors, time, covered ?? lastBall, streaks, {
            speed: currentSpeed,
            rim,
          })
        : null);

    if (pin) this.cover.reset();
    // A rim on the shaft is display evidence only. Never feed an inferred centre
    // back to the motion detector, the lane analysis or the shot statistics.
    const seed = ball ?? pin;
    if (released || moving) this.shaft.reset();
    else if (seed) this.shaft.observe(seed, time);
    const shaft = !pin && !covered ? splitRim : null;
    const evidence = ball ?? pin ?? covered;
    if (evidence && !released && !moving && !partial) this.transit.observe(evidence, time);
    let holding: FrameResult['holding'];
    const {figure, ballDiameter} = this.profile;
    if (colorPin) holding = this.pigmentPin.holding(colorPin);
    else if (pin) holding = this.occlusion.holding(pin, rods);
    else if (covered && !partial) holding = this.cover.holding;
    else if (ball && slow && !released) {
      if (colored) holding = this.pigmentPin.measured(frame, rods, colors, ball, time);
      holding ??= this.occlusion.holding(ball, rods, time);
      const figures = rods.find((r) => r.rod.index === holding?.rod)?.figures ?? [];
      const {y} = this.place(ball);
      // In front of a foot the ball shows how far the foot reaches. Beside it, the ball tells
      // nothing about the angle and need not touch the foot at all.
      if (figures.every((at) => Math.abs(at - y) > (figure.footWidth + ballDiameter / 2) / 2))
        holding = undefined;
    }
    // When the contact shadow is visible, the projected outline of the
    // shaft and toe can look like a fully raised foot. Record the physical
    // contact angle too, so replay smoothing cannot substitute that outline.
    if (colorPin && holding && this.pigmentPin.supportedAt(time)) {
      const row = rods.find((r) => r.rod.index === holding.rod);
      if (row) {
        row.tilt = -attackDirection(row.rod.team) * holding.tilt;
        row.raised = row.raisedForward = false;
      }
    }
    const estimated =
      state && currentSpeed <= RESTING_SPEED && this.onField(state.position)
        ? state.position
        : predictedTable;
    // A streak-confirmed flight supersedes the older track at the releasing foot.
    const recentlySeen =
      state !== null &&
      state.lastSeen === this.lastBall?.time &&
      time - state.lastSeen <= LANE_MAX_LOST_TIME;
    // A repeatable bright cap at the initial rod/line overlap can locate
    // the attacking zone. It cannot seed a flight, pass or possession.
    // A calibrated ball showing beside a shaft may have been placed there at any time.
    const edge =
      ((search && !this.lastBall) || (colored && !ball)) && this.detector.restingEdge;
    const resting = edge ? this.projection.ballToTable(edge) : null;
    const anchor =
      ball ?? pin ?? covered ?? shaft ?? (!released && recentlySeen ? estimated : resting);
    // A rolling rim can cross the middle line repeatedly behind a shaft.
    // The nearest row is not necessarily in control of that ball.
    const playable =
      !shaft && (!covered || holding) && currentSpeed <= LANE_MAX_BALL_SPEED ? anchor : null;
    const contact = playable
      ? ((holding && this.profile.rods[holding.rod]) ?? alignedRod(this.place(playable), rods, this.profile))
      : null;
    const lanes = playable
      ? findLanes(this.place(playable), rods, this.profile, this.laneOptions, contact)
      : null;
    // Only a measured slow ball can assign a launch to a visible foot.
    // The fallback row used for a dead ball must not register a shot.
    if (released || restarted || this.detector.pigmented || (ball && currentSpeed > RESTING_SPEED))
      this.release.reset();
    else if (ball) this.release.arm(frame, ball, time, contact);
    if (ball && contact && !released && currentSpeed <= RESTING_SPEED) {
      this.shots.setContact(contact, time);
      this.flight.setSetup(contact, time);
    }
    if (!colorPin && pin && lanes && this.occlusion.confirmedAt(time))
      this.flight.setSetup(lanes.rod, time);
    const spot = lanes && anchor && this.place(anchor);
    const positions =
      spot && this.laneOptions.bestPositions
        ? this.bestPositions(spot, rods, lanes, time)
        : null;
    if (!positions) {
      this.lastPositions = null;
    }
    const straightOpen =
      !!spot &&
      straightShotGaps(spot.x, lanes.rod, rods, this.profile).some(
        (gap) => spot.y >= gap.from && spot.y <= gap.to,
      );
    return {
      time,
      ball,
      detectedColor: this.detector.detectedColor,
      tracked: ball ? (state?.position ?? ball) : anchor,
      estimatedPin: !!pin,
      coveredBall: !!(covered || shaft || resting) && !pin && !ball,
      reconstructed: !!shaft,
      departure: moving ? this.transit.departure : undefined,
      holding,
      speed: pin || !state ? 0 : this.realSpeed(state.position, state.velocity),
      rods,
      lanes,
      positions,
      straightOpen,
      measured,
      event,
      goal,
    };
  }

  private onField({x, y}: Point): boolean {
    return x >= 0 && x <= this.profile.length && y >= 0 && y <= this.profile.width;
  }

  private bestPositions(
    ball: Point,
    rods: RodObservation[],
    lanes: LaneAnalysis,
    time: number,
  ): PositionAnalysis | null {
    const last = this.lastPositions;
    if (
      last?.analysis?.rod.index === lanes.rod.index &&
      time - last.time >= 0 &&
      time - last.time < POSITIONS_INTERVAL
    ) {
      return last.analysis;
    }
    const analysis = findBestPositions(ball, rods, this.profile, this.laneOptions, lanes.rod);
    this.lastPositions = {analysis, time};
    return analysis;
  }

  /**
   * A ball that disappears into a goal mouth while moving towards it scores. Its velocity comes
   * from the last two detections: the smoothed track lags behind a hard shot.
   */
  private detectGoal(
    frame: FrameData | null,
    ball: Point | null,
    time: number,
    interval: number,
  ): Team | null {
    if (ball && frame) {
      this.lastBall = {p: ball, v: this.rawVelocity(), time, interval};
      this.goalArmed = true;
      this.rail = null;
      this.passage = this.watchGoalLine(frame, ball, time);
      return null;
    }
    const last = this.lastBall;
    if (!last || !this.goalArmed) return null;
    const wait = Math.max(
      GOAL_CONFIRM,
      Math.min(MAX_GOAL_CONFIRM, GOAL_CHECK_FRAMES * last.interval),
    );
    if (time - last.time < wait) {
      if (!frame) return null;
      if (this.rail && time - last.time <= 0.18 && this.rail.escaped(frame)) this.goalArmed = false;
      this.passage?.observe(frame, time);
      return null;
    }
    if (this.passage?.confirmed) {
      this.goalArmed = false;
      return this.passage.scorer;
    }
    const mouth = goalMouth(this.marked);
    const r = this.profile.ballDiameter / 2;
    const {p} = last;
    let v = last.v;
    // A slowly rolling ball can advance by less than one pixel in its last
    // frame. Use a longer baseline if several measurements agree near the line.
    if (Math.abs(v.x) < GOAL_MIN_SPEED && Math.min(p.x, this.profile.length - p.x) < GOAL_ZONE) {
      const start = this.history.find((s) => s.t >= last.time - VELOCITY_GAP);
      if (start && last.time - start.t >= 0.06) {
        v = {
          x: (p.x - start.p.x) / (last.time - start.t),
          y: (p.y - start.p.y) / (last.time - start.t),
        };
      }
    }
    // The goal the ball is heading for and how far it still had to go.
    // A slow ball can roll past a keeper. Require a sustained approach into
    // the last ball radius, inside both posts, before lowering the speed floor.
    const start = this.history.find((s) => s.t >= last.time - 0.2);
    if (
      start &&
      Math.abs(v.x) < GOAL_MIN_SPEED / 2 &&
      last.time - start.t >= 0.12 &&
      Math.min(p.x, this.profile.length - p.x) < r &&
      Math.abs(p.x - start.p.x) > 2 * r &&
      this.history
        .filter((s) => s.t >= start.t)
        .every((s) => Math.abs(s.p.x - p.x) <= Math.abs(start.p.x - p.x) + r / 2)
    ) {
      v = {
        x: (p.x - start.p.x) / (last.time - start.t),
        y: (p.y - start.p.y) / (last.time - start.t),
      };
    }
    const rolledIn =
      start &&
      last.time - start.t >= 0.06 &&
      Math.min(p.x, this.profile.length - p.x) < r * 1.4 &&
      Math.abs(p.x - start.p.x) > r &&
      p.y > mouth.min &&
      p.y < mouth.max &&
      (p.x - start.p.x) * v.x > 0;
    const minSpeed = rolledIn ? GOAL_MIN_SPEED * 0.5 : GOAL_MIN_SPEED;
    const towardsHome = v.x < -minSpeed;
    const towardsAway = v.x > minSpeed;
    if (!towardsHome && !towardsAway) {
      return null;
    }
    const distance = towardsHome ? p.x : this.profile.length - p.x;
    // Outside the immediate goal area a slow ball hidden behind the keeper
    // must not be extrapolated farther in time than its measured velocity.
    if (distance > GOAL_ZONE && distance > Math.abs(v.x) * VELOCITY_GAP) return null;
    if (distance > Math.min(this.profile.length / 5, GOAL_ZONE + Math.abs(v.x) * GOAL_LOOKAHEAD)) {
      return null;
    }
    const y = p.y + (v.y * distance) / Math.abs(v.x);
    // For a long extrapolation the whole centreline must point through the mouth.
    const tolerance = distance > GOAL_ZONE ? 0 : r;
    if (y < mouth.min - tolerance || y > mouth.max + tolerance) {
      return null;
    }
    this.goalArmed = false;
    // A ball in the home goal is a goal for the away team.
    return towardsHome ? 'away' : 'home';
  }

  private watchGoalLine(frame: FrameData, ball: Point, time: number): GoalPassage | null {
    // The extra check is specific to a white ball that actually approached the mouth.
    const {length, ballDiameter} = this.profile;
    if (
      this.calibration.ballColor ||
      this.detector.pigmented ||
      Math.min(ball.x, length - ball.x) > GOAL_ZONE
    )
      return null;
    const mouth = goalMouth(this.marked);
    if (ball.y < mouth.min || ball.y > mouth.max) return null;
    const start = this.history.find((s) => s.t >= time - DEFAULT_SHOT_OPTIONS.maxGap);
    const direction = ball.x < length / 2 ? -1 : 1;
    if (!start || (ball.x - start.p.x) * direction < ballDiameter / 2) return null;
    return new GoalPassage(
      frame,
      this.marked,
      ball,
      (p) => this.projection.ballToImage(p),
      direction < 0 ? 'away' : 'home',
    );
  }

  /** Velocity between the last two detections (mm/s), zero if they are too far apart. */
  private rawVelocity(): Point {
    const [a, b] = this.history.slice(-2);
    if (!a || !b || b.t - a.t <= 0 || b.t - a.t > VELOCITY_GAP) {
      return {x: 0, y: 0};
    }
    return {x: (b.p.x - a.p.x) / (b.t - a.t), y: (b.p.y - a.p.y) / (b.t - a.t)};
  }

  /** Something at rest here only looks like the ball. Forgets the track that led there. */
  ignore(p: Point, time: number): void {
    this.ignored = this.ignored.filter(({until}) => time < until);
    this.ignored.push({p, until: time + IGNORE_TIME});
    this.lastBall = this.passage = this.rail = this.lastRim = null;
    this.history.length = 0;
    this.tracker.reset();
    this.shots.reset();
    this.release.reset();
    this.exposure.reset();
    this.flight.reset();
    this.occlusion.reset();
    this.pigmentPin.reset();
    this.cover.reset();
    this.shaft.reset();
    this.transit.reset();
  }

  /** The ball itself is here now. */
  heed(p: Point): void {
    this.ignored = this.ignored.filter((other) => distance(p, other.p) >= 2 * IGNORED_RADIUS);
  }

  reset(): void {
    this.ignored = [];
    this.lastRods.clear();
    this.lastRim = null;
    this.history.length = 0;
    this.lastPositions = null;
    this.lastBall = null;
    this.passage = null;
    this.rail = null;
    this.goalArmed = true;
    this.detector.reset();
    this.tracker.reset();
    this.shots.reset();
    this.release.reset();
    this.exposure.reset();
    this.flight.reset();
    this.occlusion.reset();
    this.pigmentPin.reset();
    this.cover.reset();
    this.shaft.reset();
    this.transit.reset();
    this.lastTime = null;
    this.previousField = null;
  }

  /**
   * A rod nobody can see right now (e.g. a dark goalie in front of a dark goal wall, or a hand
   * over it) keeps its last known position for a while, otherwise it is assumed centred. Either
   * way its figures are marked as not seen, so the overlay shows them as uncertain.
   */
  private withMemory(rods: RodObservation[], time: number): RodObservation[] {
    return rods.map((observation) => {
      const {rod} = observation;
      if (observation.figures.length > 0) {
        const {figures, raised, raisedForward, tilt} = observation;
        this.lastRods.set(rod.index, {figures, raised, raisedForward, tilt, time});
        return observation;
      }
      const last = this.lastRods.get(rod.index);
      const recent = last && time - last.time <= ROD_MEMORY_SECONDS ? last : null;
      const figures = recent?.figures ?? rod.figures;
      return {
        rod,
        figures,
        seen: figures.map(() => false),
        raised: recent?.raised,
        raisedForward: recent?.raisedForward,
        tilt: recent?.tilt,
      };
    });
  }

  private ballRadiusAt(x: number, y: number): number {
    const table = this.projection.ballToTable({x, y});
    return (this.profile.ballDiameter / 2) * this.projection.pixelsPerMm(table);
  }

  /** Printed field lines and dots in frame pixels, so the ball detector does not take them for the ball. */
  private emblemMask(width: number, height: number): Uint8Array | undefined {
    const {length, width: across, emblemRadius} = this.profile;
    if (!emblemRadius) return;
    const mask = new Uint8Array(width * height);
    const center = {x: length / 2, y: across / 2};
    const c = this.projection.toImage(center);
    const radius = emblemRadius * this.projection.pixelsPerMm(center);
    markSegment(mask, width, height, c, c, radius);
    return mask;
  }

  private fieldLinesMask(width: number, height: number): Uint8Array {
    const mask = new Uint8Array(width * height);
    const toImage = (p: Point) => this.projection.toImage(p);
    const tolerance = this.profile.markingWidth / 2 + FIELD_LINE_TOLERANCE;
    for (const marking of this.profile.markings) {
      if (marking.kind === 'dot') {
        const scale = this.projection.pixelsPerMm(marking.center);
        const c = toImage(marking.center);
        markSegment(mask, width, height, c, c, (marking.radius + tolerance) * scale, 2);
        continue;
      }
      const path = markingPath(marking);
      for (let k = 1; k < path.length; k++) {
        const scale = this.projection.pixelsPerMm(path[k]!);
        markSegment(
          mask,
          width,
          height,
          toImage(path[k - 1]!),
          toImage(path[k]!),
          tolerance * scale,
        );
      }
    }
    return mask;
  }

  /** Playing field without the rods or their reflection margin. */
  private fieldMask(width: number, height: number): Uint8Array {
    // Field outline at floor and at ball-centre height: from an angle a ball at the far wall
    // reaches above the floor outline.
    const {length: L, width: W} = this.profile;
    const corners = [
      {x: 0, y: 0},
      {x: L, y: 0},
      {x: L, y: W},
      {x: 0, y: W},
    ];
    const field = convexHull([
      ...corners.map((p) => this.projection.toImage(p)),
      ...corners.map((p) => this.projection.ballToImage(p)),
    ]);
    // Only the area inside the raised rim is visible. From behind a goal the
    // near wall otherwise contributes the cabinet, score counters and glare.
    const rim = corners.map((p) =>
      this.projection.toImageAtHeight(p, this.profile.cabinet.wallHeight),
    );
    const {rodHeight} = this.profile;
    const radius = this.profile.rodDiameter / 2 + 1;
    const rods = this.profile.rods.map((rod) => {
      // Beyond the walls too: seen from the side, the raised rod sections towards the handles
      // lie over the field in the image.
      const ends = [-ROD_BEYOND_WALL, W + ROD_BEYOND_WALL].map((y) => ({
        axis: this.projection.toImageAtHeight({x: rod.x, y}, rodHeight),
        side: this.projection.toImageAtHeight({x: rod.x + radius, y}, rodHeight),
        top: this.projection.toImageAtHeight({x: rod.x, y}, rodHeight + radius),
      }));
      const [a, b] = ends;
      const length = Math.hypot(b.axis.x - a.axis.x, b.axis.y - a.axis.y) || 1;
      const n = {x: -(b.axis.y - a.axis.y) / length, y: (b.axis.x - a.axis.x) / length};
      // Half width of the projected circular cross-section, measured across the rod's image.
      const half = ({axis, side, top}: (typeof ends)[number]) =>
        Math.hypot(
          (side.x - axis.x) * n.x + (side.y - axis.y) * n.y,
          (top.x - axis.x) * n.x + (top.y - axis.y) * n.y,
        );
      const ha = half(a) + ROD_MARGIN;
      const hb = half(b) + ROD_MARGIN;
      return [
        {x: a.axis.x + n.x * ha, y: a.axis.y + n.y * ha},
        {x: b.axis.x + n.x * hb, y: b.axis.y + n.y * hb},
        {x: b.axis.x - n.x * hb, y: b.axis.y - n.y * hb},
        {x: a.axis.x - n.x * ha, y: a.axis.y - n.y * ha},
      ];
    });
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = {x: x + 0.5, y: y + 0.5};
        if (
          insideConvexPolygon(field, p) &&
          insideConvexPolygon(rim, p) &&
          !rods.some((rod) => insideConvexPolygon(rod, p))
        ) {
          mask[y * width + x] = 1;
        }
      }
    }
    return mask;
  }
}

/** Sets every pixel within `radius` of the segment a-b. */
function markSegment(
  mask: Uint8Array,
  width: number,
  height: number,
  a: Point,
  b: Point,
  radius: number,
  marking = 1,
): void {
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + radius));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - radius));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + radius));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - a.x;
      const py = y + 0.5 - a.y;
      const t = length2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / length2)) : 0;
      if (Math.hypot(px - t * dx, py - t * dy) <= radius) {
        mask[y * width + x] = Math.max(mask[y * width + x]!, marking);
      }
    }
  }
}

/**
 * Median colour of the field between the rods. Measured every frame, so it follows changes
 * in lighting; the median ignores samples that hit lines, the ball or figures.
 * With a calibrated reference, return null when the field is out of view.
 */
export function pitchColor(
  frame: FrameData,
  profile: TableProfile,
  projection: TableProjection,
  reference?: Rgb,
): Rgb | null {
  const samples: Rgb[] = [];
  const rods = profile.rods;
  for (let i = 0; i < rods.length - 1; i++) {
    // 40 % between two rods: clear of figures and of the halfway line.
    const x = rods[i].x + (rods[i + 1].x - rods[i].x) * 0.4;
    for (let y = 80; y < profile.width; y += 130) {
      const p = projection.toImage({x, y});
      const color = sampleColor(frame, p.x, p.y, 1);
      if (color) {
        samples.push(color);
      }
    }
  }
  if (samples.length === 0) {
    return null;
  }
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  const centre = (colors: Rgb[]) => ({
    r: median(colors.map((c) => c.r)),
    g: median(colors.map((c) => c.g)),
    b: median(colors.map((c) => c.b)),
  });
  const color = centre(samples);
  if (!reference) return color;
  const field = samples.filter((c) => sameSurface(c, reference));
  // An unrelated scene can accidentally match in the median while none
  // of its actual patches have the field colour.
  if (field.length < samples.length / 4) return null;
  if (sameSurface(color, reference)) return color;
  // A group of bright figures and shadows can shift the three channel
  // medians independently. If nearly half the individual patches still
  // match the calibrated field, keep the table visible through the turn.
  return field.length >= Math.max(12, samples.length * 0.45) ? centre(field) : null;
}

export function sameSurface(sample: Rgb, reference: Rgb): boolean {
  const green = (c: Rgb) => c.g - Math.max(c.r, c.b);
  return (
    colorDistance(sample.r, sample.g, sample.b, reference) < 31 &&
    (green(reference) < 9 || green(sample) > Math.max(2, green(reference) * 0.27))
  );
}
