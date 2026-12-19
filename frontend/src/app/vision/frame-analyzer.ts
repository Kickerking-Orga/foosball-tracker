import {BallDetector, DEFAULT_BALL_OPTIONS} from './ball-detector';
import {BallTracker} from './ball-tracker';
import {rodEndPoints, tableCorners, type Calibration} from './calibration';
import {sampleColor, type FrameData, type Rgb} from './color';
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
  findLanes,
  straightShotGaps,
  type LaneAnalysis,
  type LaneOptions,
} from './lanes';
import {findBestPositions, type PositionAnalysis} from './positions';
import {DEFAULT_SHOT_OPTIONS, ShotDetector, type ShotEvent} from './shot-detector';
import {shotStyle, type BallSample} from './shot-style';
import {goalMouth, markingPath, type TableProfile, type Team} from './table';

/** Seconds a ball may be hidden (e.g. by a figure) while lanes are still shown. */
const LANE_MAX_LOST_TIME = 0.2;
/**
 * mm/s; for a slow ball, prefer the last confirmed position over drifting during a short occlusion.
 */
const RESTING_SPEED = 500;
/** Printed lines are masked this much wider than drawn, for calibration errors (mm). */
const FIELD_LINE_TOLERANCE = 10;
/** A ball that vanishes this close to a goal line, inside the mouth, is a goal ... */
const GOAL_ZONE = 70;
/** ... once it has stayed away this long (s) ... */
const GOAL_CONFIRM = 0.4;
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
const ROD_MARGIN = 2;
/** mm/s; a faster ball is in flight and not controlled by any rod. */
const LANE_MAX_BALL_SPEED = 2000;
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
  /** Raw detection in table mm. */
  ball: Point | null;
  /** Smoothed or estimated ball position in table mm; not a new measurement when `ball` is null. */
  tracked: Point | null;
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
  ) {
    const scale = (p: Point) => ({x: p.x * width, y: p.y * height});
    this.fieldToImage = computeHomography(tableCorners(profile), calibration.corners.map(scale));
    this.imageToField = invertMat3(this.fieldToImage);
    this.rodsToImage =
      calibration.rodEnds?.length === 4
      ? computeHomography(rodEndPoints(profile), calibration.rodEnds.map(scale))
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
  readonly projection: TableProjection;
  private readonly detector: BallDetector;
  private readonly tracker = new BallTracker();
  private readonly shots: ShotDetector;
  private readonly figures: FigureLocator;
  private lastTime: number | null = null;
  private lastBall: { p: Point; v: Point; time: number } | null = null;
  private readonly history: BallSample[] = [];
  private lastPositions: { analysis: PositionAnalysis | null; time: number } | null = null;
  private goalArmed = true;
  private readonly lastRods = new Map<
    number,
    { figures: number[]; raised: boolean | undefined; time: number }
  >();

  constructor(
    private readonly profile: TableProfile,
    private readonly calibration: Calibration,
    width: number,
    height: number,
    private readonly laneOptions: LaneOptions = DEFAULT_LANE_OPTIONS,
  ) {
    this.projection = new TableProjection(profile, calibration, width, height);
    this.detector = new BallDetector(
      width,
      height,
      this.fieldMask(width, height),
      {...DEFAULT_BALL_OPTIONS, ballColor: calibration.ballColor},
      this.fieldLinesMask(width, height),
    );
    this.shots = new ShotDetector(profile, {...DEFAULT_SHOT_OPTIONS, reach: laneOptions.reach});
    this.figures = new FigureLocator(
      profile,
      (p, z) => this.projection.toImageAtHeight(p, z),
      width,
      height,
    );
  }

  /**
   * @param time stream time in seconds (real time, already corrected for slow motion)
   * @param measure also place every figure on its own, for measuring the table
   */
  process(frame: FrameData, time: number, measure = false): FrameResult {
    // Video rewound or skipped: the background and the tracks no longer fit.
    if (this.lastTime !== null && (time < this.lastTime || time - this.lastTime > MAX_FRAME_GAP)) {
      this.reset();
    }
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
    const {measurement: ball, state, restarted} = this.tracker.observe(
      observations.map((candidate) => ({
        ...this.projection.ballToTable(candidate),
        sizeCost: candidate.sizeCost,
        strong: candidate.strong,
      })),
      time,
      dt,
      this.profile.ballDiameter,
    );
    const event = restarted && ball ? this.shots.startTrack(ball, time) : this.shots.push(ball, time);
    if (ball && !restarted) {
      this.history.push({p: ball, t: time});
    }
    while (this.history.length > 0 && time - this.history[0]!.t > HISTORY_SECONDS) {
      this.history.shift();
    }
    if (event && event.kind !== 'move') {
      event.style = shotStyle(event, this.history) ?? undefined;
    }
    if (restarted && ball) {
      this.history.length = 0;
      this.history.push({p: ball, t: time});
    }

    const {homeColor, awayColor} = this.calibration;
    const colors = homeColor && awayColor ? {home: homeColor, away: awayColor} : null;
    const field = colors ? this.fieldColor(frame) : null;
    const rods = colors ? this.withMemory(this.figures.locate(frame, colors, field), time) : [];
    const measured =
      measure && colors ? this.figures.measure(frame, colors, field, MEASURE_MARGIN) : null;

    // Lanes only make sense while a rod controls the ball: skip them for a ball in flight and
    // for a ball that has been gone for longer than a short occlusion by a figure.
    const currentSpeed = state ? Math.hypot(state.velocity.x, state.velocity.y) : 0;
    const estimated =
      state && currentSpeed <= RESTING_SPEED && this.onField(state.position)
      ? state.position
      : predictedTable;
    const recentlySeen = state !== null && time - state.lastSeen <= LANE_MAX_LOST_TIME;
    const anchor = ball ?? (recentlySeen ? estimated : null);
    const lanes =
      anchor && currentSpeed <= LANE_MAX_BALL_SPEED
      ? findLanes(anchor, rods, this.profile, this.laneOptions)
      : null;
    const positions =
      lanes && anchor && this.laneOptions.bestPositions
      ? this.bestPositions(anchor, rods, lanes, time)
      : null;
    if (!positions) {
      this.lastPositions = null;
    }
    const straightOpen =
      !!lanes &&
      !!anchor &&
      straightShotGaps(anchor.x, lanes.rod, rods, this.profile).some(
        (gap) => anchor.y >= gap.from && anchor.y <= gap.to,
      );
    const goal = this.detectGoal(ball, time);
    if (goal) {
      this.tracker.reset();
    }

    return {
      time,
      ball,
      tracked: ball ? (state?.position ?? ball) : goal ? null : estimated,
      speed: currentSpeed,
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
    const analysis = findBestPositions(ball, rods, this.profile, this.laneOptions);
    this.lastPositions = {analysis, time};
    return analysis;
  }

  /**
   * A ball that disappears into a goal mouth while moving towards it scores. Its velocity comes
   * from the last two detections: the smoothed track lags behind a hard shot.
   */
  private detectGoal(ball: Point | null, time: number): Team | null {
    if (ball) {
      this.lastBall = {p: ball, v: this.rawVelocity(), time};
      this.goalArmed = true;
      return null;
    }
    const last = this.lastBall;
    if (!last || !this.goalArmed || time - last.time < GOAL_CONFIRM) {
      return null;
    }
    const mouth = goalMouth(this.profile);
    const r = this.profile.ballDiameter / 2;
    const {p, v} = last;
    // The goal the ball is heading for and how far it still had to go.
    const towardsHome = v.x < -GOAL_MIN_SPEED;
    const towardsAway = v.x > GOAL_MIN_SPEED;
    if (!towardsHome && !towardsAway) {
      return null;
    }
    const distance = towardsHome ? p.x : this.profile.length - p.x;
    if (distance > GOAL_ZONE + Math.abs(v.x) * GOAL_LOOKAHEAD) {
      return null;
    }
    const y = p.y + (v.y * distance) / Math.abs(v.x);
    if (y < mouth.min - r || y > mouth.max + r) {
      return null;
    }
    this.goalArmed = false;
    // A ball in the home goal is a goal for the away team.
    return towardsHome ? 'away' : 'home';
  }

  /** Velocity between the last two detections (mm/s), zero if they are too far apart. */
  private rawVelocity(): Point {
    const [a, b] = this.history.slice(-2);
    if (!a || !b || b.t - a.t <= 0 || b.t - a.t > VELOCITY_GAP) {
      return {x: 0, y: 0};
    }
    return {x: (b.p.x - a.p.x) / (b.t - a.t), y: (b.p.y - a.p.y) / (b.t - a.t)};
  }

  reset(): void {
    this.lastRods.clear();
    this.history.length = 0;
    this.lastPositions = null;
    this.lastBall = null;
    this.goalArmed = true;
    this.detector.reset();
    this.tracker.reset();
    this.shots.reset();
    this.lastTime = null;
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
        const {figures, raised} = observation;
        this.lastRods.set(rod.index, {figures, raised, time});
        return observation;
      }
      const last = this.lastRods.get(rod.index);
      const recent = last && time - last.time <= ROD_MEMORY_SECONDS ? last : null;
      const figures = recent?.figures ?? rod.figures;
      return {rod, figures, seen: figures.map(() => false), raised: recent?.raised};
    });
  }

  /**
   * Median colour of the field between the rods. Measured every frame, so it follows changes
   * in lighting; the median ignores samples that hit lines, the ball or figures.
   */
  private fieldColor(frame: FrameData): Rgb | null {
    const samples: Rgb[] = [];
    const rods = this.profile.rods;
    for (let i = 0; i < rods.length - 1; i++) {
      // 40 % between two rods: clear of figures and of the halfway line.
      const x = rods[i].x + (rods[i + 1].x - rods[i].x) * 0.4;
      for (let y = 80; y < this.profile.width; y += 130) {
        const p = this.projection.toImage({x, y});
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
    return {
      r: median(samples.map((c) => c.r)),
      g: median(samples.map((c) => c.g)),
      b: median(samples.map((c) => c.b)),
    };
  }

  private ballRadiusAt(x: number, y: number): number {
    const table = this.projection.ballToTable({x, y});
    return (this.profile.ballDiameter / 2) * this.projection.pixelsPerMm(table);
  }

  /** Printed field lines and dots in frame pixels, so the ball detector does not take them for the ball. */
  private fieldLinesMask(width: number, height: number): Uint8Array {
    const mask = new Uint8Array(width * height);
    const toImage = (p: Point) => this.projection.toImage(p);
    const tolerance = this.profile.markingWidth / 2 + FIELD_LINE_TOLERANCE;
    for (const marking of this.profile.markings) {
      if (marking.kind === 'dot') {
        const scale = this.projection.pixelsPerMm(marking.center);
        const c = toImage(marking.center);
        markSegment(mask, width, height, c, c, (marking.radius + tolerance) * scale);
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
        if (insideConvexPolygon(field, p) && !rods.some((rod) => insideConvexPolygon(rod, p))) {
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
        mask[y * width + x] = 1;
      }
    }
  }
}
