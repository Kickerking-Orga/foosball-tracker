import {distance, type Point} from './geometry';
import type {BallSample, ShotStyle} from './shot-style';
import {
  attackDirection,
  controllingRod,
  goalMouth,
  targetGoalX,
  type Rod,
  type TableProfile,
} from './table';

export type MoveKind = 'shot' | 'pass' | 'move';

export interface ShotEvent {
  /** Start of the movement in seconds (stream time). */
  time: number;
  speedKmh: number;
  rod: Rod | null;
  kind: MoveKind;
  from: Point;
  to: Point;
  /** The ball touched a side wall on the way. */
  bank: boolean;
  /** Direction of the first frames of the move, before any wall: how the ball was played. */
  heading?: Point;
  /** Set-up and line of the shot, added by the frame analyser. */
  style?: ShotStyle;
  /** Observed motion streaks in chronological order, for reviewing a blurred shot. */
  trail?: BallSample[];
}

export interface ShotDetectorOptions {
  /** mm/s from which a movement counts as a shot or pass. */
  minSpeed: number;
  /** Faster segments are treated as detector jumps (mm/s). */
  maxPlausibleSpeed: number;
  /** Two detections further apart in time are not combined into a speed (s). */
  maxGap: number;
  /** How far from the rod centre a figure can still play the ball (mm). */
  reach: number;
}

export const DEFAULT_SHOT_OPTIONS: ShotDetectorOptions = {
  minSpeed: 2500,
  maxPlausibleSpeed: 25000,
  maxGap: 0.15,
  reach: 60,
};

interface Sample {
  p: Point;
  t: number;
  contact?: Rod;
}

interface ActiveMove {
  from: Sample;
  /** End of the first fast segment; with `from` it gives the direction the ball was played in. */
  first: Sample;
  /** Last sample within the release window, for the speed the ball was played with. */
  release: Sample;
  /** Fastest segment so far; a clearly slower one means the ball hit something (mm/s). */
  peak: number;
  /** The release measurement is over: window passed, wall or figure hit. */
  released: boolean;
  last: Sample;
  /** Movement in the last segment (mm), to notice a bounce off a side wall or a figure. */
  lastStep: Point;
  /** Started by bouncing off a wall or figure, or deflected without a kick: nobody played it. */
  rebound: boolean;
  bank: boolean;
}

/** A ball centre this close to a side wall touches it (mm beyond one ball radius). */
const WALL_TOUCH = 6;
/**
 * The sideways movement turning this close to a side wall is a bounce off it (mm beyond one ball
 * radius): at 40 km/h the ball covers 18 cm between two frames, the touch itself is rarely seen.
 */
const WALL_BOUNCE = 60;
/** Cosine of the bend (45°) from which a ball away from the walls must have hit a figure. */
const DEFLECTED = Math.SQRT1_2;
/** The speed a ball was played with is measured over the start of its move (s) ... */
const RELEASE_WINDOW = 0.12;
/** ... until a frame is this much slower than the fastest one: the ball hit a figure. */
const RELEASE_DROP = 0.7;
/** A move ending this close to the opponent's goal line went at the goal, even if wide (mm). */
const AT_GOAL_LINE = 150;
/** A move starting this soon after the ball was fast is a deflection, unless it was kicked (s). */
const DEFLECT_WINDOW = 0.15;
/** A figure can only take speed away; a ball this much faster than just before was kicked. */
const KICK_GAIN = 1.5;

/**
 * Turns the stream of raw ball detections into shot / pass events. Speed is the straight-line
 * distance over the first RELEASE_WINDOW of the move: with only a few frames per shot, jitter in
 * timestamps and in the ball position (partly hidden behind rods) would dominate a single
 * segment, and later the ball slows down, bounces off a wall or a figure.
 */
export class ShotDetector {
  private last: Sample | null = null;
  private active: ActiveMove | null = null;
  /** Speed of the last segment, also below `minSpeed` (mm/s). */
  private stepSpeed = 0;
  /** Time and speed of the last fast segment. */
  private fastAt = -Infinity;
  private fastSpeed = 0;

  constructor(
    private readonly profile: TableProfile,
    private readonly options: ShotDetectorOptions = DEFAULT_SHOT_OPTIONS,
  ) {
  }

  reset(): void {
    this.last = null;
    this.active = null;
    this.stepSpeed = 0;
    this.fastAt = -Infinity;
  }

  /** Finish an observed move without joining it to a new, unrelated ball track. */
  startTrack(position: Point, time: number): ShotEvent | null {
    const event = this.finish();
    this.reset();
    this.last = {p: position, t: time};
    return event;
  }

  /** Associate the visible foot with this exact launch sample, never a later track. */
  setContact(rod: Rod, time: number): void {
    if (this.last?.t === time) this.last.contact = rod;
  }

  push(position: Point | null, time: number): ShotEvent | null {
    const {minSpeed, maxPlausibleSpeed, maxGap} = this.options;

    if (!position) {
      // Ball vanished (e.g. into the goal or occluded): close a running move once the gap is too long.
      if (this.active && time - this.active.last.t > maxGap) {
        return this.finish();
      }
      return null;
    }

    const sample = {p: position, t: time};
    const previous = this.last;
    this.last = sample;
    if (!previous) {
      return null;
    }

    const dt = time - previous.t;
    if (dt <= 0) {
      return null;
    }
    if (dt > maxGap) {
      this.stepSpeed = 0;
      return this.active ? this.finish() : null;
    }

    const speed = distance(previous.p, position) / dt;
    if (speed > maxPlausibleSpeed) {
      return null;
    }
    // What the ball still had before this segment: a move that dipped below minSpeed (rolling
    // out, figure touch) and speeds up again without a kick is no new shot.
    const carried = Math.max(
      this.stepSpeed,
      time - this.fastAt <= DEFLECT_WINDOW ? this.fastSpeed : 0,
    );
    this.stepSpeed = speed;
    if (speed >= minSpeed) {
      this.fastAt = time;
      this.fastSpeed = speed;
    }

    if (speed < minSpeed) {
      return this.active ? this.finish() : null;
    }

    if (!this.active) {
      this.active = this.start(previous, sample, speed <= KICK_GAIN * carried, speed);
      return null;
    }

    const move = this.active;
    const dx = position.x - previous.p.x;
    const dy = position.y - previous.p.y;
    const dirX = move.last.p.x - move.from.p.x;
    const dirY = move.last.p.y - move.from.p.y;
    // Turned sideways next to a wall while still going the same way along the table: a bank.
    const offWall =
      move.lastStep.y * dy < 0 &&
      Math.sign(dx) === Math.sign(dirX) &&
      (this.nearWall(previous.p) || this.nearWall(position));
    if (offWall || this.atWall(position)) {
      move.bank = true;
    }
    const reversed = !offWall && dirX * dx + dirY * dy < 0;
    // Between two frames a fast ball can reach the wall and come back unseen.
    const {x: stepX, y: stepY} = move.lastStep;
    const maybeWall =
      stepY * dy < 0 &&
      this.wallDistance(previous.p) + this.wallDistance(position) < 1.5 * Math.abs(stepY);
    const deflected =
      !offWall &&
      !maybeWall &&
      stepX * dx + stepY * dy < DEFLECTED * Math.hypot(stepX, stepY) * Math.hypot(dx, dy);
    if (reversed || deflected) {
      // Rebound off a figure (or straight back off a wall): the original move is over. Its line
      // up to there tells where it was going, not where the figure sent the ball. A ball pulled
      // sideways and then kicked forward gains speed: that is the shot itself.
      const event = this.finish();
      this.active = this.start(previous, sample, reversed || speed <= KICK_GAIN * carried, speed);
      return event;
    }
    if (move.bank || speed < RELEASE_DROP * move.peak || time - move.from.t > RELEASE_WINDOW) {
      move.released = true;
    }
    if (!move.released) {
      move.release = sample;
      move.peak = Math.max(move.peak, speed);
    }
    move.lastStep = {x: dx, y: dy};
    move.last = sample;
    return null;
  }

  private start(from: Sample, sample: Sample, rebound: boolean, speed: number): ActiveMove {
    return {
      from,
      first: sample,
      release: sample,
      peak: speed,
      released: false,
      last: sample,
      lastStep: {x: sample.p.x - from.p.x, y: sample.p.y - from.p.y},
      rebound,
      bank: !rebound && this.atWall(sample.p),
    };
  }

  private finish(): ShotEvent | null {
    const move = this.active;
    this.active = null;
    if (!move) {
      return null;
    }
    const rod = move.from.contact ?? controllingRod(this.profile, move.from.p.x, this.options.reach);
    const event: ShotEvent = {
      time: move.from.t,
      speedKmh: releaseSpeed(move) * 0.0036,
      rod,
      kind: 'move',
      from: move.from.p,
      to: move.last.p,
      bank: move.bank,
      heading: {x: move.first.p.x - move.from.p.x, y: move.first.p.y - move.from.p.y},
    };
    if (!move.rebound) {
      event.kind = classify(this.profile, event);
    }
    return event;
  }

  private atWall(p: Point): boolean {
    return this.wallDistance(p) <= WALL_TOUCH;
  }

  private nearWall(p: Point): boolean {
    return this.wallDistance(p) <= WALL_BOUNCE;
  }

  /** Distance of the ball's edge from the nearer side wall (mm). */
  private wallDistance(p: Point): number {
    return Math.min(p.y, this.profile.width - p.y) - this.profile.ballDiameter / 2;
  }
}

/**
 * Speed the ball was played with (mm/s). The kick happens somewhere between the last frame with
 * the ball lying and the first with it moving, so with more than one moving frame the speed is
 * taken from the first moving frame on.
 */
function releaseSpeed(move: ActiveMove): number {
  const start = move.release === move.first ? move.from : move.first;
  return distance(start.p, move.release.p) / (move.release.t - start.t);
}

/**
 * Where a move towards the rod's target goal crosses the goal line (table y), from its observed
 * direction; null if it does not go forward.
 */
export function goalLineCrossing(
  profile: TableProfile,
  rod: Rod,
  from: Point,
  to: Point,
): number | null {
  const dx = to.x - from.x;
  if (Math.sign(dx) !== attackDirection(rod.team)) {
    return null;
  }
  const goalX = targetGoalX(profile, rod.team);
  return from.y + ((to.y - from.y) * (goalX - from.x)) / dx;
}

/**
 * Where a shot crosses the goal line (table y). A direct shot follows its whole observed move; a
 * bank shot follows the direction it was played in, mirrored at the side walls – after the wall
 * the line from start to end no longer points where the ball goes.
 */
export function shotCrossing(profile: TableProfile, event: ShotEvent): number | null {
  const rod = event.rod;
  if (!rod) {
    return null;
  }
  if (!event.bank || !event.heading) {
    return goalLineCrossing(profile, rod, event.from, event.to);
  }
  const along = {x: event.from.x + event.heading.x, y: event.from.y + event.heading.y};
  const y = goalLineCrossing(profile, rod, event.from, along);
  if (y === null) {
    return null;
  }
  // Unfold the reflections: the ball centre bounces one radius away from each wall.
  const low = profile.ballDiameter / 2;
  const span = profile.width - profile.ballDiameter;
  const t = (((y - low) % (2 * span)) + 2 * span) % (2 * span);
  return low + (t <= span ? t : 2 * span - t);
}

function classify(profile: TableProfile, event: ShotEvent): MoveKind {
  if (!event.rod) {
    return 'move';
  }
  // Extend the observed direction to the goal line and check whether it ends in the goal mouth.
  const y = shotCrossing(profile, event);
  if (y === null) {
    return 'move';
  }
  // Generous on purpose: a shot that misses narrowly or hits the post is still a shot.
  const mouth = goalMouth(profile);
  const tolerance = profile.ballDiameter;
  if (y >= mouth.min - tolerance && y <= mouth.max + tolerance) {
    return 'shot';
  }
  // A pass ends at an own rod; a move that reached the opponent's goal line went wide of the goal.
  const goalX = targetGoalX(profile, event.rod.team);
  return Math.abs(event.to.x - goalX) <= AT_GOAL_LINE ? 'shot' : 'pass';
}
