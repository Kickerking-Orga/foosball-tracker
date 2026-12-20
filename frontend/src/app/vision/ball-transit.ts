import {distance, type Point} from './geometry';
import type {BallSample} from './shot-style';
import type {TableProfile} from './table';

interface Flight {
  start: BallSample;
  last: BallSample;
  v: Point;
}

/**
 * Motion blur can erase a fast ball for several frames, even on a missed shot.
 * Require two successive streaks moving away from a known position. A moving
 * figure along its shaft, or a single flash, cannot release the ball. Only
 * display coordinates are produced, never a new scoring observation.
 */
export class BallTransit {
  private last: BallSample | null = null;
  private pending: {start: BallSample; next: BallSample}[] = [];
  private flight: Flight | null = null;
  /** First blurred sample, available only on the frame confirming take-off. */
  departure?: BallSample;
  constructor(private readonly profile: TableProfile) {}
  reset() {
    this.departure = undefined;
    this.last = null;
    this.flight = null;
    this.pending = [];
  }
  observe(p: Point, time: number) {
    this.last = {p, t: time};
  }
  estimate(streaks: Point[], time: number): Point | null {
    this.departure = undefined;
    const {length, width, ballDiameter: d} = this.profile;
    const points = streaks.filter((p) => Math.min(p.x, p.y, length - p.x, width - p.y) > 0.34 * d);
    const flight = this.flight;
    if (flight) {
      const dt = time - flight.last.t;
      if (dt <= 0) return dt === 0 ? flight.last.p : null;
      if (dt > 0.065 || time - flight.start.t > 0.32) {
        this.reset();
        return null;
      }
      const guess = {x: flight.last.p.x + dt * flight.v.x, y: flight.last.p.y + dt * flight.v.y};
      const step = distance(guess, flight.last.p);
      const best = points.reduce<Point | null>(
        (a, b) => (!a || distance(b, guess) < distance(a, guess) ? b : a),
        null,
      );
      if (
        best &&
        distance(best, guess) < d + step * 0.48 &&
        distance(best, flight.last.p) > step * 0.23
      ) {
        const {p} = flight.last;
        flight.v = {
          x: (0.65 * (best.x - p.x)) / dt + 0.35 * flight.v.x,
          y: (0.65 * (best.y - p.y)) / dt + 0.35 * flight.v.y,
        };
        flight.last = {p: best, t: time};
        return best;
      }
      return null;
    }
    const last = this.last;
    if (!last || time - last.t > 0.09 || time <= last.t) {
      this.pending = [];
      return null;
    }
    let candidate: Flight | null = null;
    let score = Infinity;
    for (const {start, next} of this.pending) {
      const dt = time - next.t;
      if (dt <= 0 || dt > 0.055) continue;
      const ratio = dt / (next.t - start.t);
      const dx = next.p.x - start.p.x,
        dy = next.p.y - start.p.y;
      for (const p of points) {
        const vx = p.x - next.p.x,
          vy = p.y - next.p.y;
        const advance = Math.abs(p.x - start.p.x);
        if (
          advance < 2.3 * d ||
          advance / (time - start.t) < 1300 ||
          dx * vx <= 0 ||
          Math.abs(vx) < 0.65 * d
        )
          continue;
        // The leg and the trim of an opposing row can flash in two
        // consecutive frames. A release must have a consistent heading.
        const firstStep = Math.hypot(dx, dy);
        const secondStep = Math.hypot(vx, vy);
        if (dx * vx + dy * vy < 0.8 * firstStep * secondStep) continue;
        const dev = Math.hypot(vx - dx * ratio, vy - dy * ratio);
        if (secondStep > dt * 12000 || dev > d + 0.54 * firstStep * ratio || dev >= score) continue;
        score = dev;
        this.departure = next;
        // The centroid of a short first streak can fall close to either
        // endpoint. Use the complete take-off interval for the initial speed.
        const duration = time - start.t;
        candidate = {
          start,
          last: {p, t: time},
          v: {x: (p.x - start.p.x) / duration, y: (p.y - start.p.y) / duration},
        };
      }
    }
    if (candidate) {
      this.flight = candidate;
      this.pending = [];
      return candidate.last.p;
    }
    // One blank frame behind a shaft is possible. Never skip a competing
    // streak to combine unrelated highlights across the keeper's area.
    if (!points.length) {
      this.pending = this.pending.filter(({next}) => time - next.t < 0.025);
      return null;
    }
    this.pending = [];
    for (const p of points) {
      if (
        Math.abs(p.x - last.p.x) > d * 0.7 &&
        distance(p, last.p) < Math.min(4.5 * d, d + 11000 * (time - last.t))
      )
        this.pending.push({start: last, next: {p, t: time}});
    }
    return null;
  }
}
