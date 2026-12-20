import {distance, type Point} from './geometry';

export interface BallObservation extends Point {
  sizeCost: number;
  strong: boolean;
}

interface TrackingResult {
  measurement: Point | null;
  state: BallState | null;
  /** The measurement starts a new track and cannot be joined to the previous one. */
  restarted: boolean;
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

/**
 * Alpha-beta filter in table coordinates. Used for smoothing and for predicting where to
 * look in the next frame; shot speeds are measured from raw detections instead.
 */
export class BallTracker {
  private state: BallState | null = null;
  private lastStrong = -Infinity;
  private pending: {position: Point; time: number} | null = null;

  constructor(private readonly options: BallTrackerOptions = DEFAULT_OPTIONS) {}

  reset(): void {
    this.state = null;
    this.lastStrong = -Infinity;
    this.pending = null;
  }

  predict(time: number): Point | null {
    if (!this.state || time - this.state.lastSeen > this.options.maxLostTime) {
      return null;
    }
    const dt = time - this.state.time;
    return {
      x: this.state.position.x + this.state.velocity.x * dt,
      y: this.state.position.y + this.state.velocity.y * dt,
    };
  }

  observe(
    observations: readonly BallObservation[],
    time: number,
    frameInterval: number,
    diameter: number,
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
      const speed = Math.hypot(state.velocity.x, state.velocity.y);
      const reachable = diameter + this.options.maxSpeed * age;
      const gate = 1.5 * diameter + speed * Math.min(age, frameInterval);
      let match: BallObservation | null = null;
      let matchCost = Infinity;
      for (const observation of observations) {
        const error = distance(observation, prediction);
        if (error > gate || distance(observation, state.position) > reachable) {
          continue;
        }
        if (!observation.strong && (error > diameter || time - this.lastStrong > MAX_WEAK_TIME)) {
          continue;
        }
        const cost = observation.sizeCost + (observation.strong ? 0 : 1) + error / gate;
        if (cost < matchCost) {
          match = observation;
          matchCost = cost;
        }
      }
      if (match) {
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
    }
    if (!pending || pending.time !== time) {
      this.pending = best ? {position: best, time} : null;
    }
    if (!state) {
      this.state = null;
    }
    return {measurement: null, state, restarted: false};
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
