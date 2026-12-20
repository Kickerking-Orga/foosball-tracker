import type {FrameData} from './color';
import type {RodObservation} from './figure-detector';
import type {TableProjection} from './frame-analyzer';
import {distance, type Point} from './geometry';
import type {TableProfile} from './table';

// Seconds from a measurement or pin to the first rim, from a visible rim
// through complete occlusion, and from the original observation overall.
const ACQUIRE_WITHIN = 0.24;
const MAX_HIDDEN = 1.5;
const MAX_TRACK = 6;

/**
 * Recover a stationary white ball split by a shaft. Search along the shaft,
 * independently of the figures, so one foot can hand it over to another.
 * These are display estimates only, never new measurements.
 */
export class ShaftBall {
  private pairedAt = -Infinity;
  private seed: {p: Point; time: number} | null = null;
  private rim: {p: Point; time: number; rod: number; foot: number; y: number} | null = null;

  constructor(
    private readonly profile: TableProfile,
    private readonly projection: TableProjection,
  ) {}

  /** A current rim plus a recent pair can outweigh a passing highlight.
   * A position carried by the foot alone can never block a departure. */
  visibleAt(time: number): boolean {
    return this.rim?.time === time && time - this.pairedAt <= 0.35;
  }

  reset(): void {
    this.pairedAt = -Infinity;
    this.seed = this.rim = null;
  }

  observe(p: Point, time: number): void {
    this.pairedAt = -Infinity;
    this.seed = {p, time};
    this.rim = null;
  }

  estimate(frame: FrameData, rods: RodObservation[], time: number): Point | null {
    const seed = this.seed;
    if (!seed) return null;
    const last = this.rim ?? seed;
    const age = time - last.time;
    if (
      !rods.length ||
      age < 0 ||
      age > (this.rim ? MAX_HIDDEN : ACQUIRE_WITHIN) ||
      time - seed.time > MAX_TRACK
    ) {
      this.reset();
      return null;
    }
    const {projection, profile} = this;
    const centre = projection.ballToImage(last.p);
    const radius = profile.ballDiameter / 2;
    const r = radius * projection.pixelsPerMm(last.p);
    if (!Number.isFinite(r) || r < 3) return null;
    const plausible = (p: Point) =>
      Math.min(p.x, profile.length - p.x, p.y, profile.width - p.y) >= radius &&
      distance(p, seed.p) <= 8 * radius;
    for (const row of rods) {
      const {rod} = row;
      if (rod.role === 'goalie' || (this.rim && this.rim.rod !== rod.index)) continue;
      const axis = projection.rodToImage({x: rod.x, y: last.p.y});
      const end = projection.rodToImage({x: rod.x, y: last.p.y + radius});
      const length = distance(axis, end);
      if (!length || distance(centre, axis) > 2.2 * r) continue;
      const dx = (end.x - axis.x) / length;
      const dy = (end.y - axis.y) / length;
      const offset = (centre.x - axis.x) * dx + (centre.y - axis.y) * dy;
      const anchor = {x: axis.x + offset * dx, y: axis.y + offset * dy};
      // A quick pass can enter the shaft from more than one radius
      // away. Only two bright edges can acquire it at that distance.
      const far = distance(anchor, centre) > r;
      const {data, width, height} = frame;
      const light = (along: number, across: number) => {
        const x = Math.floor(anchor.x + dx * along - dy * across);
        const y = Math.floor(anchor.y + dy * along + dx * across);
        if (x < 0 || y < 0 || x >= width || y >= height) return NaN;
        const i = (y * width + x) * 4;
        const lo = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
        const hi = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
        return hi - lo < 35 ? lo : NaN;
      };
      // Ignore the metal itself, even when the specular highlight is
      // brighter than the ball. Require evidence on both sides.
      const near = r * (profile.rodDiameter / profile.ballDiameter) + 0.65;
      const step = Math.max(1, Math.round(r / 5));
      let best = -Infinity;
      let shift = 0;
      let both = false;
      for (let u = -Math.floor(1.7 * r); u <= 1.7 * r; u += step) {
        for (const side of [-1, 1]) {
          const bright = light(u, side * near);
          const edge = light(u, side * r * 0.85);
          const field = light(u, side * r * 1.42);
          if (!(bright > 143 && edge > 138 && bright - field > 25 && edge - field > 18)) continue;
          const opposite = light(u, -side * near);
          const shadow = Math.min(light(u, -side * r * 1.12), light(u, -side * r * 1.36));
          const beyond = light(u, -side * r * 2.12);
          const paired = opposite > 143 && opposite - beyond > 25;
          const shaded = shadow < 78 && beyond - shadow > 34;
          if (!paired && (!shaded || far)) continue;
          // A transverse painted stripe continues beyond the ball's diameter.
          const left = light(u - 1.35 * r, side * near);
          const right = light(u + 1.35 * r, side * near);
          if (!(left < bright - 20 || right < bright - 20)) continue;
          const score = bright + edge - (12 * Math.abs(u)) / r;
          if (score > best) {
            best = score;
            shift = u;
            both = paired;
          }
        }
      }
      if (best > 0) {
        const p = projection.ballToTable({x: anchor.x + dx * shift, y: anchor.y + dy * shift});
        if (!plausible(p)) continue;
        const foot = row.raised
          ? -1
          : row.figures.findIndex((y, i) => row.seen[i] && Math.abs(y - p.y) < 1.65 * radius);
        if (both) this.pairedAt = time;
        this.rim = {p, time, rod: rod.index, foot, y: row.figures[foot] ?? 0};
        return p;
      }
      // A foot may completely cover the two edges during the handover.
      // Only the same observed foot can move it, without refreshing the timer.
      const rim = this.rim;
      if (rim && !row.raised && row.seen[rim.foot]) {
        const y = row.figures[rim.foot]!;
        const p = {x: rim.p.x, y: rim.p.y + y - rim.y};
        if (Math.abs(y - rim.y) < 1.5 * radius && plausible(p)) {
          rim.y = y;
          rim.p = p;
          return p;
        }
      }
      if (rim) rim.foot = -1;
    }
    return null;
  }
}
