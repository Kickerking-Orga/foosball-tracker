import {RAISED_TILT} from '../vision/figure-detector';
import type {TableProjection} from '../vision/frame-analyzer';
import {distance} from '../vision/geometry';
import {contactTilt} from '../vision/occluded-ball';
import type {TableProfile} from '../vision/table';
import type {Pose} from './goal-chapters';
import {poseBatchCut} from './held-ball';

const MAX_GAP = 10;
const APPROACH = 0.35;
const RETURN = 0.12;
export const SHAFT_WINDOW = MAX_GAP + APPROACH + RETURN;

const direct = (p: Pose) => !!p.ball && !p.covered && !p.pin && !p.reconstructed;

/**
 * An oblique camera can hide a trapped ball for several seconds behind the
 * metal shaft. Only repair the replay after seeing it return at the same foot.
 * No generated point can seed another hold.
 */
export class ShaftHold {
  constructor(
    private readonly profile: TableProfile,
    /** Of the camera on air. */
    public projection: TableProjection,
    private readonly factor: number,
  ) {}

  /** Keep the measured approach across worker batch boundaries, even when
   * the gap begins just after a batch is sent. */
  cut(poses: Pose[]): number {
    if (!poses.length) return 0;
    const end = poses.at(-1)!;
    const regular = poseBatchCut(poses, this.factor, this.profile);
    const gap = this.gap(poses);
    const since = (gap?.start.time ?? end.time) - APPROACH * this.factor;
    return Math.min(
      regular,
      poses.findIndex((p) => p.time >= since),
    );
  }

  private gap(poses: Pose[]) {
    const tail = poses.at(-1)!;
    let back = poses.length;
    while (back > 0 && poses[back - 1]!.ball) {
      const p = poses[back - 1]!;
      if (
        !direct(p) ||
        p.interrupted ||
        poses.length - back >= 3 ||
        tail.time - p.time > RETURN * this.factor
      )
        return;
      back--;
    }
    let i = back - 1;
    while (i >= 0 && !poses[i]!.ball) {
      const p = poses[i]!;
      if (p.interrupted || tail.time - p.time > (MAX_GAP + RETURN) * this.factor) return;
      i--;
    }
    if (i < 0 || i === back - 1) return;
    const start = poses[i]!;
    const d = this.profile.ballDiameter;
    if (start.interrupted || start.reconstructed || (start.speed ?? 0) > 16 * d) return;
    // Seek the point where a partial track crossed the occluding shaft.
    // Its last extrapolation may already have drifted past the shaft.
    let first = i;
    while (
      first > 0 &&
      poses[first]!.covered &&
      start.time - poses[first - 1]!.time <= APPROACH * this.factor
    ) {
      const prev = poses[first - 1]!;
      if (
        !prev.ball ||
        prev.interrupted ||
        prev.reconstructed ||
        poses[first]!.time - prev.time > 0.1 * this.factor
      )
        return;
      first--;
    }
    const a = poses[first]!;
    if (
      !a.pin &&
      (!direct(a) ||
        first === 0 ||
        !direct(poses[first - 1]!) ||
        a.time - poses[first - 1]!.time > 0.1 * this.factor ||
        (a.speed ?? 0) > 16 * d)
    )
      return;
    for (const rod of this.profile.rods) {
      const row = start.rods[rod.index];
      if (
        !row ||
        Math.abs(row[2]) >= RAISED_TILT ||
        rod.role === 'goalie' ||
        Math.abs(start.ball!.x - rod.x) > 2.4 * d
      )
        continue;
      const j = rod.figures.findIndex(
        (y, k) => row[1] & (1 << k) && Math.abs(start.ball!.y - row[0] - y + rod.figures[0]!) <= d,
      );
      if (j < 0) continue;
      const offset = rod.figures[j]! - rod.figures[0]!;
      const axis = (y: number) =>
        this.projection.ballToTable(this.projection.rodToImage({x: rod.x, y})).x;
      const reach = Math.abs(axis(start.ball!.y) - rod.x);
      if (
        reach < 0.7 * d ||
        reach > 1.7 * d ||
        Math.abs(a.ball!.x - rod.x) > 2 * d ||
        Math.abs(a.ball!.y - row[0] - offset) > 2 * d
      )
        continue;
      for (let k = i; k >= first; k--) {
        const p = poses[k]!;
        if (
          Math.abs(p.rods[rod.index]?.[2] ?? 1) < RAISED_TILT &&
          Math.abs(p.ball!.x - axis(p.ball!.y)) <= 0.4 * d
        )
          return {start, back, rod, offset, mask: 1 << j, axis, k};
      }
    }
    return;
  }

  bridge(poses: Pose[]): number {
    if (poses.length < 5 || !direct(poses.at(-1)!) || poses.at(-4)!.ball) return 0;
    const gap = this.gap(poses);
    if (!gap || poses.length - gap.back !== 3) return 0;
    const {back, rod, offset, mask, axis, k} = gap;
    const entry = poses[k]!,
      exit = poses[back]!;
    const duration = (exit.time - entry.time) / this.factor;
    const d = this.profile.ballDiameter;
    const a = entry.ball!,
      b = exit.ball!;
    const dy = (p: Pose) => p.ball!.y - p.rods[rod.index]![0] - offset;
    if (
      duration < 1 ||
      duration > MAX_GAP ||
      !exit.rods[rod.index] ||
      Math.abs(b.x - axis(b.y)) > 0.75 * d ||
      Math.abs(dy(exit)) > d ||
      Math.abs(dy(entry)) > d
    )
      return 0;
    let raised = 0,
      totalRaised = 0,
      still = 0,
      longest = 0;
    const initial = entry.rods[rod.index]!;
    if (!(initial[1] & mask)) return 0;
    let restY = initial[0];
    for (let i = k + 1; i < poses.length; i++) {
      const p = poses[i]!,
        prev = poses[i - 1]!;
      const row = p.rods[rod.index];
      const dt = (p.time - prev.time) / this.factor;
      if (
        !row ||
        !(row[1] & mask) ||
        dt <= 0 ||
        dt > 0.100001 ||
        p.interrupted ||
        p.pin ||
        p.holding ||
        Math.abs(row[0] - prev.rods[rod.index]![0]) > 4 + 1800 * dt
      )
        return 0;
      if (
        i >= back &&
        (Math.abs(row[2]) >= RAISED_TILT ||
          distance(p.ball!, b) > 0.4 * d ||
          (p.speed ?? 0) > 16 * d)
      )
        return 0;
      // Ignore isolated tilt noise only, never a sustained turn or repeated spins.
      if (Math.abs(row[2]) >= RAISED_TILT) {
        raised += dt;
        totalRaised += dt;
        if (raised > 0.055 || totalRaised > Math.min(0.12, duration * 0.05)) return 0;
      } else raised = 0;
      if (Math.abs(row[0] - restY) > 0.4 * d) {
        restY = row[0];
        still = 0;
      } else still += dt;
      longest = Math.max(longest, still);
    }
    if (longest < 1) return 0;
    const points = [];
    for (let i = k + 1; i < back; i++) {
      const p = poses[i]!;
      const from = Math.max(0, 1 - (p.time - entry.time) / (0.12 * this.factor));
      const to = Math.max(0, 1 - (exit.time - p.time) / (0.12 * this.factor));
      const y = p.rods[rod.index]![0] + offset + from * dy(entry) + to * dy(exit);
      const x = axis(y) * (1 - from - to) + a.x * from + b.x * to;
      if (Math.min(y, this.profile.width - y, x, this.profile.length - x) < d / 2) return 0;
      points.push({x, y});
    }
    points.forEach((ball, i) => {
      const p = poses[k + 1 + i]!;
      p.ball = ball;
      p.covered = true;
      p.reconstructed = true;
      // Keep the 3D foot tangent to the reconstructed ball until it rolls
      // clear. This tilt has no role in the lane, possession or pass logic.
      const lateral = dy(p);
      if (Math.abs(lateral) < (d + this.profile.figure.footWidth) / 2) {
        const tilt = contactTilt(this.profile, ball.x - rod.x, lateral);
        if (tilt !== null) p.holding = {rod: rod.index, tilt};
      }
    });
    return points.length;
  }
}
