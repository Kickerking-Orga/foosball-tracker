import {sampleColor, type FrameData} from './color';
import type {Point} from './geometry';
import {DEFAULT_SHOT_OPTIONS, type ShotEvent} from './shot-detector';
import {attackDirection, goalMouth, type TableProfile} from './table';

const DEPTHS = 18;
interface Lane {
  sign: number;
  y: number;
  pixels: Point[];
  previous: Uint8Array;
  current: Uint8Array;
  approach?: number;
}

/** At low frame rates an entire shot may be visible only as a pale stripe
 * in one exposure. Look for an isolated pulse along a goal lane. Require it
 * to fade again in the next frame and use the normal rebound check afterwards. */
export class ExposureShot {
  private lanes: Lane[] = [];
  private count = 0;
  private recent?: {p: Point; time: number};
  constructor(
    private readonly profile: TableProfile,
    private readonly project: (p: Point) => Point,
  ) {}

  reset(): void {
    this.count = 0;
    this.recent = undefined;
  }

  private prepare() {
    const d = this.profile.ballDiameter;
    const mouth = goalMouth(this.profile);
    for (const sign of [-1, 1]) {
      const target = sign > 0 ? this.profile.length : 0;
      const step = d / 4;
      const half = Math.floor((mouth.max - mouth.min) / (2 * step)) - 1;
      for (let lane = -half; lane <= half; lane++) {
        const y = this.profile.width / 2 + lane * step;
        this.lanes.push({
          sign,
          y,
          pixels: Array.from({length: DEPTHS}, (_, i) =>
            this.project({x: target - (sign * i * d) / 2, y}),
          ),
          previous: new Uint8Array(DEPTHS),
          current: new Uint8Array(DEPTHS),
        });
      }
    }
  }

  observe(frame: FrameData, ball: Point | null, time: number, dt: number): ShotEvent | null {
    if (dt < 0.025 || dt > 0.065) {
      this.reset();
      return null;
    }
    if (!this.lanes.length) this.prepare();
    const d = this.profile.ballDiameter;
    let lanes = 0;
    let best: ShotEvent | null = null,
      max = 0;
    for (const lane of this.lanes) {
      const {sign, y, pixels, previous, current} = lane;
      let first = DEPTHS,
        last = -1,
        score = 0,
        count = 0;
      const approach = lane.approach;
      lane.approach = undefined;
      let run = 0,
        arrival = false;
      for (let i = 0; i < DEPTHS; i++) {
        const p = pixels[i]!;
        const color = sampleColor(frame, p.x, p.y, 1);
        const value = color ? (color.r + color.g) / 2 : 0;
        const peak = current[i]!;
        const change = peak - Math.max(previous[i]!, value);
        previous[i] = peak;
        current[i] = value;
        // A fast shot can span two exposures. Require three consecutive
        // samples in the outer half followed by a separate pulse at the
        // mouth in this same lane. A stationary reflection cannot qualify.
        run = change >= 20 && peak >= 95 ? run + 1 : 0;
        if (run >= 3 && i >= 11) lane.approach = i;
        if (run >= 3 && i <= 4) arrival = true;
        if (change < 11 || peak < 95) continue;
        first = Math.min(first, i);
        last = i;
        score += Math.min(33, change);
        count++;
      }
      // Half-diameter intervals, allowing a shaft to mask two samples.
      if (ball || this.count < 2) continue;
      const split = this.count >= 3 && arrival && approach !== undefined && last <= 5;
      if (split) last = approach;
      else if (first > 8 || last - first < 8 || count < 8 || last - first + 1 - count > 2) continue;
      lanes++;
      if (score <= max) continue;
      const target = sign > 0 ? this.profile.length : 0;
      const from = {x: target - (sign * last * d) / 2, y},
        to = {x: target - (sign * first * d) / 2, y};
      const speed = Math.abs(to.x - from.x) / dt;
      if (speed < DEFAULT_SHOT_OPTIONS.minSpeed || speed > DEFAULT_SHOT_OPTIONS.maxPlausibleSpeed)
        continue;
      const contact = this.recent;
      const rod =
        contact &&
        time - contact.time < 0.16 &&
        Math.abs(contact.p.y - y) < 2 * d &&
        this.profile.rods.find(
          (r) =>
            r.role === 'attack' &&
            attackDirection(r.team) === sign &&
            Math.abs(contact.p.x - r.x) < this.profile.figure.pivotToFoot,
        );
      // A long clearance may start out of sight. Demand a longer streak
      // closer to the mouth and leave the releasing rod unassigned.
      if (!rod && !split && (first > 4 || count < 9)) continue;
      max = score;
      best = {
        kind: 'shot',
        bank: false,
        rod: rod || null,
        time: time - dt,
        from,
        to,
        trail: [
          {t: time - dt, p: from},
          {t: time, p: to},
        ],
        speedKmh: speed * 0.0036,
      };
    }
    this.count++;
    if (ball) this.recent = {p: ball, time};
    if (best) this.reset();
    // A hand or an exposure flash spans many adjacent lanes.
    return lanes > 6 ? null : best;
  }
}
