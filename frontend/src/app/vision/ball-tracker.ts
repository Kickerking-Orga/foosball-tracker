import {distance, type Point} from './geometry';
import type {TableProfile} from './table';

export interface BallObservation extends Point {
  sizeCost: number;
  strong: boolean;
}

interface TrackingResult {
  measurement: Point | null;
  state: BallState | null;
  /** The measurement starts a new track and cannot be joined to the previous one. */
  restarted: boolean;
  /** First sighting of a shot after a hidden frame, confirmed by this measurement. */
  launch?: {p: Point; t: number};
}

export interface BallState {
  position: Point;
  /** mm per second */
  velocity: Point;
  /** Time of the filtered position in seconds. */
  time: number;
  /** Time of the last actual detection in seconds. */
  lastSeen: number;
}

export interface BallTrackerOptions {
  alpha: number;
  beta: number;
  /** After this many seconds without detection the track is dropped. */
  maxLostTime: number;
  /** Velocities above this (mm/s) are treated as detector jumps and clamped. */
  maxSpeed: number;
}

const DEFAULT_OPTIONS: BallTrackerOptions = {
  alpha: 0.85,
  beta: 0.5,
  maxLostTime: 0.5,
  maxSpeed: 20000,
};

const MAX_WEAK_TIME = 0.2;
const MAX_CONFIRMATION_GAP = 0.12;
const MAX_DIRECTION_CHANGE_GAP = 0.08;
const MAX_RELIABLE_COST = Math.log(2);
const MIN_SCORE_LEAD = 0.35;
/** A launch may hide the ball for a frame or two; two sightings on one line must follow (s). */
const LAUNCH_WINDOW = 0.1;
/** Cosine of the largest bend between both legs of a launch. */
const LAUNCH_STRAIGHT = 0.96;
/** The kick lies somewhere in the first leg, which can look slower but hardly faster. */
const LAUNCH_SPEED_RATIO = 1.4;

/** A possible start of a track and, if it was clear as well, the sighting before it. */
interface Sighting {
  position: Point;
  time: number;
  clear: boolean;
  before?: {position: Point; time: number};
}

/** Where a ball on this track is at `time`. */
function ahead({position, velocity, time: from}: BallState, time: number): Point {
  const dt = time - from;
  return {x: position.x + velocity.x * dt, y: position.y + velocity.y * dt};
}

/**
 * Alpha-beta filter in table coordinates. Used for smoothing and for predicting where to
 * look in the next frame; shot speeds are measured from raw detections instead.
 */
export class BallTracker {
  private state: BallState | null = null;
  private lastStrong = -Infinity;
  private pending: Sighting | null = null;
  /** Last measurement and the speed between the last two: the filter lags behind a kick. */
  private seen: {position: Point; velocity: Point; time: number} | null = null;

  constructor(private readonly options: BallTrackerOptions = DEFAULT_OPTIONS) {}

  reset(): void {
    this.state = null;
    this.lastStrong = -Infinity;
    this.pending = null;
    this.seen = null;
  }

  predict(time: number): Point | null {
    if (!this.state || time - this.state.lastSeen > this.options.maxLostTime) {
      return null;
    }
    return ahead(this.state, time);
  }

  observe(
    observations: readonly BallObservation[],
    time: number,
    frameInterval: number,
    {ballDiameter: diameter, width}: Pick<TableProfile, 'ballDiameter' | 'width'>,
  ): TrackingResult {
    const prediction = this.predict(time);
    const state = prediction ? this.state : null;
    const strong = observations
      .filter((observation) => observation.strong)
      .sort((a, b) => a.sizeCost - b.sizeCost);
    const best = strong[0];
    const clear =
      best &&
      best.sizeCost <= MAX_RELIABLE_COST &&
      (!strong[1] || strong[1].sizeCost - best.sizeCost >= MIN_SCORE_LEAD)
        ? best
        : null;

    if (state && prediction) {
      const age = Math.max(0, time - state.lastSeen);
      const reachable = diameter + this.options.maxSpeed * age;
      const tracks = this.tracks(state, time, diameter / 2, width);
      let match: BallObservation | null = null;
      let matched = state;
      let matchCost = Infinity;
      for (const observation of observations) {
        // The filtered track comes first: only a ball it cannot explain needs another one.
        const reaches = tracks.map((track) => ({
          track,
          error: distance(observation, ahead(track, time)),
          gate:
            1.5 * diameter +
            Math.hypot(track.velocity.x, track.velocity.y) * Math.min(age, frameInterval),
        }));
        const {track, error, gate} = reaches.find((r) => r.error <= r.gate) ?? reaches[0]!;
        if (error > gate || distance(observation, state.position) > reachable) {
          continue;
        }
        if (!observation.strong && (error > diameter || time - this.lastStrong > MAX_WEAK_TIME)) {
          continue;
        }
        const cost = observation.sizeCost + (observation.strong ? 0 : 1) + error / gate;
        if (cost < matchCost) {
          match = observation;
          matched = track;
          matchCost = cost;
        }
      }
      if (match) {
        this.state = matched;
        return this.accept(match, time, false);
      }

      // A kick or rebound can invalidate the predicted direction in one frame.
      if (
        clear &&
        age <= frameInterval &&
        age <= MAX_DIRECTION_CHANGE_GAP &&
        distance(clear, state.position) <= reachable
      ) {
        return this.accept(clear, time, false);
      }
      const launch = clear && this.launch(state, clear, time, diameter);
      if (launch) return launch;
    }

    const pending = this.pending;
    // Confirm a fresh track before turning a single bright flash into a ball.
    // Repeated passes at the same timestamp are used for still photos.
    if (pending && time >= pending.time && time - pending.time <= MAX_CONFIRMATION_GAP) {
      const match = strong.find(
        (observation) => distance(observation, pending.position) <= diameter,
      );
      if (match) {
        return this.accept(match, time, true);
      }
      const passing = clear && this.passing(pending, clear, time, diameter);
      if (passing) return passing;
    }
    if (!pending || pending.time !== time) {
      const before =
        pending?.clear && time - pending.time <= MAX_CONFIRMATION_GAP ? pending : undefined;
      this.pending = best
        ? {
            position: best,
            time,
            clear: !!clear,
            before: before && {position: before.position, time: before.time},
          }
        : null;
    }
    if (!state) {
      this.state = null;
    }
    return {measurement: null, state, restarted: false};
  }

  /** The filtered track, the raw speed of the last two measurements and both after a bank. */
  private tracks(state: BallState, time: number, radius: number, width: number): BallState[] {
    const {seen} = this;
    const raw =
      seen && seen.time === state.lastSeen && time > seen.time
        ? [{position: seen.position, velocity: seen.velocity, time: seen.time, lastSeen: seen.time}]
        : [];
    return [state, ...raw].flatMap((track) => {
      const {y} = ahead(track, time);
      const wall = y < radius ? radius : y > width - radius ? width - radius : null;
      if (wall === null) return [track];
      const {position, velocity} = track;
      const bounced = {
        ...track,
        position: {x: position.x, y: 2 * wall - position.y},
        velocity: {x: velocity.x, y: -velocity.y},
      };
      return [track, bounced];
    });
  }

  /**
   * A shot can pass under the next shaft in the very frame after the kick. A single bright spot
   * further ahead proves nothing, but a second one on the same line from the last measured
   * position, at a matching speed, is the ball in flight.
   */
  private launch(
    state: BallState,
    clear: BallObservation,
    time: number,
    diameter: number,
  ): TrackingResult | null {
    const {pending, seen} = this;
    if (!pending || !seen || seen.time !== state.lastSeen) return null;
    const before = pending.time - seen.time;
    const after = time - pending.time;
    if (before <= 0 || after <= 0 || before + after > LAUNCH_WINDOW) return null;
    const a = {x: pending.position.x - seen.position.x, y: pending.position.y - seen.position.y};
    const b = {x: clear.x - pending.position.x, y: clear.y - pending.position.y};
    const [first, second] = [Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)];
    const speed = second / after;
    if (
      Math.min(first, second) < diameter ||
      speed > this.options.maxSpeed ||
      first / before > LAUNCH_SPEED_RATIO * speed ||
      a.x * b.x + a.y * b.y < LAUNCH_STRAIGHT * first * second
    )
      return null;
    const position = {x: clear.x, y: clear.y};
    const velocity = {x: b.x / after, y: b.y / after};
    this.pending = null;
    this.lastStrong = time;
    this.seen = {position, velocity, time};
    this.state = {position, velocity, time, lastSeen: time};
    return {
      measurement: position,
      state: this.state,
      restarted: false,
      launch: {p: {x: pending.position.x, y: pending.position.y}, t: pending.time},
    };
  }

  /**
   * A fast ball never stays within its own diameter from one picture to the next. Three clear
   * sightings in a row on one line at a steady speed start a track as well.
   */
  private passing(
    pending: Sighting,
    clear: BallObservation,
    time: number,
    diameter: number,
  ): TrackingResult | null {
    const {before} = pending;
    if (!pending.clear || !before) return null;
    const [first, second] = [pending.time - before.time, time - pending.time];
    if (first <= 0 || second <= 0) return null;
    const {position: from} = pending;
    const steady = {
      x: from.x + ((from.x - before.position.x) * second) / first,
      y: from.y + ((from.y - before.position.y) * second) / first,
    };
    const velocity = {x: (clear.x - from.x) / second, y: (clear.y - from.y) / second};
    if (
      distance(steady, clear) > diameter ||
      Math.hypot(velocity.x, velocity.y) > this.options.maxSpeed
    )
      return null;
    const position = {x: clear.x, y: clear.y};
    this.reset();
    this.lastStrong = time;
    this.seen = {position, velocity, time};
    this.state = {position, velocity, time, lastSeen: time};
    return {measurement: position, state: this.state, restarted: true};
  }

  private accept(observation: BallObservation, time: number, restarted: boolean): TrackingResult {
    if (restarted) {
      this.reset();
    }
    this.pending = null;
    if (observation.strong) {
      this.lastStrong = time;
    }
    const {x, y} = observation;
    const measurement = {x, y};
    const {seen} = this;
    const dt = seen ? time - seen.time : 0;
    if (!seen || dt > 0)
      this.seen = {
        position: measurement,
        velocity: seen
          ? {x: (x - seen.position.x) / dt, y: (y - seen.position.y) / dt}
          : {x: 0, y: 0},
        time,
      };
    return {measurement, state: this.update(measurement, time), restarted};
  }

  private update(measurement: Point, time: number): BallState {
    const {alpha, beta, maxSpeed} = this.options;
    const state = this.state;
    const predicted = this.predict(time);

    if (!state || !predicted) {
      this.state = {position: measurement, velocity: {x: 0, y: 0}, time, lastSeen: time};
      return this.state;
    }

    const dt = time - state.time;
    if (dt <= 0) {
      return state;
    }
    const rx = measurement.x - predicted.x;
    const ry = measurement.y - predicted.y;
    let vx = state.velocity.x + (beta / dt) * rx;
    let vy = state.velocity.y + (beta / dt) * ry;
    const speed = Math.hypot(vx, vy);
    if (speed > maxSpeed) {
      vx *= maxSpeed / speed;
      vy *= maxSpeed / speed;
    }
    this.state = {
      position: {x: predicted.x + alpha * rx, y: predicted.y + alpha * ry},
      velocity: {x: vx, y: vy},
      time,
      lastSeen: time,
    };
    return this.state;
  }
}
