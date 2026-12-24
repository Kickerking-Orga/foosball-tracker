import type {FrameResult} from './frame-analyzer';
import {distance, type Point} from './geometry';
import type {TableProfile} from './table';

/** Eight rods with at most five figures and two sides, three free places and spare ones. */
export const PLACES = 56;
/** Numbers per place. Their order is fixed by the training, see `docs/tischmodell.md`. */
export const FEATURES = 34;
/** A ball at a figure lies this far in front of or behind the rod axis (mm). */
const BESIDE = 22;
/** The last speed of the ball is measured over this time (s). */
const SPEED_WINDOW = 0.1;
/** Movements of the rods right before now count separately (s). */
const RECENT = 0.15;
/** Later nobody can tell where the ball went (s). */
export const MAX_HIDDEN = 6;
/** Places closer together than this are the same answer (mm). */
const SAME_PLACE = 50;

/** What the network says about every place: logits and the shift of the ball from that place. */
export interface HiddenOutput {
  score: Float32Array;
  shift: Float32Array;
}
export type HiddenNet = (features: Float32Array, used: Float32Array) => Promise<HiddenOutput>;

export interface Guess {
  p: Point;
  /** Probability that the ball is within 5 cm. */
  share: number;
}

interface Moment {
  time: number;
  ball: Point | null;
  /** Per rod: shift of the figures (mm), signed head rotation and number of visible figures. */
  rods: {offset: number; tilt: number; seen: number}[];
}

const squash = (v: number) => Math.sign(v) * Math.log1p(Math.abs(v));
const length = (x: number, y: number) => Math.hypot(x, y);

/**
 * Collects what is known while the ball is out of sight: its last way and how the rods have moved
 * since. From this a small network chooses among all places at the figures, where a ball usually
 * hides. The answer is a guess for the display. It never counts as a measurement.
 */
export class HiddenBall {
  /** The last pictures with a ball, then all without one. */
  private seen: Moment[] = [];
  private gap: Moment[] = [];

  constructor(private readonly profile: TableProfile) {}

  reset(): void {
    this.seen = [];
    this.gap = [];
  }

  /** Takes in the result of a picture. Returns whether the ball is hidden and can be guessed. */
  observe({time, ball, rods, outsideView, goal}: FrameResult): boolean {
    const last = this.gap.at(-1) ?? this.seen.at(-1);
    if (outsideView || goal || (last && (time < last.time || time - last.time > 1))) this.reset();
    if (outsideView || goal || rods.length !== this.profile.rods.length) return false;
    // The still picture is analysed again and again.
    if (last && time === last.time && !ball) return this.gap.length > 0;
    const moment: Moment = {
      time,
      ball,
      rods: rods.map(({rod, figures, tilt, seen}) => ({
        offset: (figures[0] ?? 0) - rod.figures[0]!,
        tilt: tilt ?? 0,
        seen: seen.filter(Boolean).length,
      })),
    };
    if (ball) {
      if (this.gap.length) this.seen = [];
      this.gap = [];
      this.seen = [...this.seen.filter((m) => time - m.time <= SPEED_WINDOW), moment];
      return false;
    }
    if (!this.seen.length) return false;
    this.gap.push(moment);
    if (time - this.seen.at(-1)!.time <= MAX_HIDDEN) return true;
    this.reset();
    return false;
  }

  /** The ball is at `p` after all: seen by the ball network or concluded from its visible edges. */
  confirm(p: Point): void {
    const moment = {...this.gap.at(-1)!, ball: p};
    this.seen = this.gap.length > 1 ? [moment] : [...this.seen, moment];
    this.gap = [];
  }

  /** Mean speed over the last tenth of a second before the ball disappeared (mm/s). */
  private speed(): Point {
    const [first, last] = [this.seen[0]!, this.seen.at(-1)!];
    const dt = last.time - first.time;
    if (dt < 0.015) return {x: 0, y: 0};
    return {x: (last.ball!.x - first.ball!.x) / dt, y: (last.ball!.y - first.ball!.y) / dt};
  }

  /** Input of the network. */
  input(): {places: Point[]; features: Float32Array; used: Float32Array} {
    const {rods, length: L, width: W, ballDiameter} = this.profile;
    const start = this.seen.at(-1)!;
    const p = start.ball!;
    const v = this.speed();
    const now = this.gap.at(-1)!;
    const moments = [start, ...this.gap];
    const recent = moments.findIndex((m) => m.time >= now.time - RECENT);
    const dt = now.time - start.time;
    const speed = length(v.x, v.y);
    const r = ballDiameter / 2;
    const nearest = rods.reduce(
      (best, rod, i) => (Math.abs(rod.x - p.x) < Math.abs(rods[best]!.x - p.x) ? i : best),
      0,
    );

    // Where it would have rolled on its own.
    const way = Math.min(dt, 0.6) * (1 - 0.4 * Math.min(dt, 0.6));
    const roll = {x: p.x + v.x * way, y: p.y + v.y * way};
    for (let i = 0; i < 3; i++) {
      if (roll.y < r) roll.y = 2 * r - roll.y;
      if (roll.y > W - r) roll.y = 2 * (W - r) - roll.y;
    }
    roll.x = Math.min(L - r, Math.max(r, roll.x));
    roll.y = Math.min(W - r, Math.max(r, roll.y));

    const places: Point[] = [];
    const features = new Float32Array(PLACES * FEATURES);
    const used = new Float32Array(PLACES);
    const common = (o: Point) => [
      squash((o.x - p.x) / 40),
      squash((o.y - p.y) / 40),
      distance(o, p) / 300,
      squash((o.x - roll.x) / 40),
      squash((o.y - roll.y) / 40),
      squash(distance(o, roll) / 40),
      Math.log(dt + 0.02),
      Math.min(dt, 3),
      squash(speed / 400),
      squash(v.x / 400),
      squash(v.y / 400),
      Math.min(o.y, W - o.y) / 150,
      Math.min(o.x, L - o.x) / 300,
    ];
    const add = (o: Point, rest: number[]) => {
      if (places.length === PLACES) return;
      features.set([...common(o), ...rest], places.length * FEATURES);
      used[places.length] = 1;
      places.push(o);
    };

    rods.forEach((rod, i) => {
      const forward = rod.team === 'home' ? 1 : -1;
      const states = moments.map((m) => m.rods[i]!);
      const [first, last] = [states[0]!, states.at(-1)!];
      const tilts = states.map((s) => s.tilt);
      const path = states.reduce(
        (sum, s, k) => sum + (k ? Math.abs(s.offset - states[k - 1]!.offset) : 0),
        0,
      );
      const moved = [
        Math.abs(i - nearest) / 3,
        Number(i === nearest),
        last.tilt,
        first.tilt,
        Math.max(...tilts.map(Math.abs)),
        Math.min(...tilts),
        Math.max(...tilts),
        Math.max(...tilts.slice(recent).map(Math.abs)),
        squash((last.offset - first.offset) / 40),
        squash((last.offset - states[recent]!.offset) / 20),
        path / 300,
        states.filter((s) => s.seen > 0).length / states.length,
      ];
      for (const y of rod.figures)
        for (const side of [1, -1])
          add({x: rod.x + side * BESIDE, y: y + last.offset}, [
            side * forward,
            ...moved,
            squash((y + first.offset - p.y) / 40),
            squash(((rod.x - p.x) * forward) / 40),
            Number(rod.figures.length > 3),
            Number(rod.x > L * 0.8 || rod.x < L * 0.2),
            0,
            0,
            0,
            0,
          ]);
    });
    const shift = now.rods[nearest]!.offset - start.rods[nearest]!.offset;
    [p, {x: p.x, y: p.y + shift}, roll].forEach((o, kind) =>
      add(o, [
        ...new Array<number>(17).fill(0),
        1,
        Number(kind === 1),
        Number(kind === 2),
        Math.abs(rods[nearest]!.x - p.x) / 60,
      ]),
    );
    return {places, features, used};
  }

  /** The likeliest places, best first, each at least 5 cm from the ones before. */
  async guess(net: HiddenNet, count = 1): Promise<Guess[]> {
    const {places, features, used} = this.input();
    const {score, shift} = await net(features, used);
    const top = Math.max(...score.subarray(0, places.length));
    const weights = places.map((_, i) => Math.exp(score[i]! - top));
    const total = weights.reduce((a, b) => a + b);
    const at = places.map((o, i) => ({x: o.x + shift[i * 2]!, y: o.y + shift[i * 2 + 1]!}));
    const guesses = at.map((centre) => {
      let [share, sum, x, y] = [0, 0, 0, 0];
      at.forEach((q, i) => {
        const d = distance(centre, q);
        if (d < SAME_PLACE) share += weights[i]! / total;
        if (d >= SAME_PLACE / 2) return;
        sum += weights[i]!;
        x += weights[i]! * q.x;
        y += weights[i]! * q.y;
      });
      const inside = (value: number, size: number) =>
        Math.min(
          size - this.profile.ballDiameter / 2,
          Math.max(this.profile.ballDiameter / 2, value),
        );
      return {
        p: {x: inside(x / sum, this.profile.length), y: inside(y / sum, this.profile.width)},
        share,
      };
    });
    const best: Guess[] = [];
    for (const guess of guesses.sort((a, b) => b.share - a.share)) {
      if (best.length === count) break;
      if (best.every(({p}) => distance(p, guess.p) >= SAME_PLACE)) best.push(guess);
    }
    return best;
  }
}
