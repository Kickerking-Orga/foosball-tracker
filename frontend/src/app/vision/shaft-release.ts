import { isWhitish, type FrameData } from './color';
import type { TableProjection } from './frame-analyzer';
import { distance, type Point } from './geometry';
import { DEFAULT_SHOT_OPTIONS, type ShotEvent } from './shot-detector';
import { attackDirection, goalMouth, type Rod, type TableProfile } from './table';

interface Pixel {
  index: number;
  along: number;
  across: number;
  before: number;
}

function brightness(frame: FrameData, i: number): number {
  return Math.min(frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!);
}

/** A straight release can have just one exposure between the attacking row
 * and goal. Only accept a measured white half-disc cut by the defending shaft,
 * absent on both neighbouring frames. No inferred pin or display track enters. */
export class ShaftRelease {
  private setup?: { rod: Rod; since: number; contact: number; from: Point; time: number };
  private patch?: { origin: Point; axis: Point; radius: number; pixels: Pixel[]; source: number };
  private pending?: { event: ShotEvent; indices: number[]; time: number };

  constructor(
    private readonly profile: TableProfile,
    private readonly projection: TableProjection,
  ) {}

  reset(): void {
    this.setup = this.patch = this.pending = undefined;
  }

  arm(frame: FrameData, ball: Point, time: number, contact: Rod | null): void {
    this.pending = this.patch = undefined;
    const prev = this.setup;
    const rod = contact ?? prev?.rod;
    const mouth = goalMouth(this.profile);
    if (
      !rod ||
      rod.role !== 'attack' ||
      Math.abs(rod.x - ball.x) > DEFAULT_SHOT_OPTIONS.reach ||
      ball.y < mouth.min ||
      ball.y > mouth.max
    )
      return this.reset();
    const continuous =
      prev &&
      prev.rod === rod &&
      time > prev.time &&
      time - prev.time < 0.08 &&
      distance(prev.from, ball) <= 500 * (time - prev.time);
    if (!contact && (!continuous || time - prev.contact > 0.45)) return this.reset();
    this.setup = {
      rod,
      since: continuous ? prev.since : time,
      contact: contact ? time : prev!.contact,
      from: ball,
      time,
    };
    if (time - this.setup.since < 0.12) return;
    const defense = this.profile.rods.find((r) => r.role === 'defense' && r.team !== rod.team);
    if (!defense) return;
    const p = { x: defense.x, y: ball.y };
    const radius = (this.projection.pixelsPerMm(p) * this.profile.ballDiameter) / 2;
    if (radius < 3.5) return;
    const origin = this.projection.rodToImage(p);
    const q = this.projection.rodToImage({ ...p, y: p.y + this.profile.ballDiameter });
    const length = distance(origin, q);
    const axis = { x: (q.x - origin.x) / length, y: (q.y - origin.y) / length };
    const start = this.projection.ballToImage(ball);
    const source = 4 * (Math.floor(start.y) * frame.width + Math.floor(start.x));
    if (brightness(frame, source) < 165) return;
    const pixels: Pixel[] = [];
    const extent = Math.ceil(2.6 * radius);
    if (Math.min(origin.x, origin.y, frame.width - origin.x, frame.height - origin.y) <= extent)
      return;
    for (let y = Math.floor(origin.y) - extent; y <= origin.y + extent; y++) {
      for (let x = Math.floor(origin.x) - extent; x <= origin.x + extent; x++) {
        const dx = (x + 0.5 - origin.x) / radius,
          dy = (y + 0.5 - origin.y) / radius;
        const along = axis.x * dx + axis.y * dy,
          across = axis.x * dy - axis.y * dx;
        if (
          Math.abs(along) > 1.65 ||
          Math.abs(across) < this.profile.rodDiameter / this.profile.ballDiameter ||
          Math.abs(across) > 1.95
        )
          continue;
        const index = 4 * (y * frame.width + x);
        pixels.push({ index, along, across, before: brightness(frame, index) });
      }
    }
    this.patch = { origin, axis, radius, pixels, source };
  }

  missing(frame: FrameData, time: number): { event: ShotEvent; time: number } | null {
    const { pending, patch, setup } = this;
    this.reset();
    if (pending)
      return time > pending.time &&
        time - pending.time < 0.08 &&
        pending.indices.every((i) => brightness(frame, i) < 135)
        ? pending
        : null;
    if (!setup || !patch || brightness(frame, patch.source) > 125) return null;
    const { pixels, radius, origin, axis } = patch;
    const transient = ({ index: i, before }: Pixel) =>
      before < 125 && isWhitish(frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!, 175, 45);
    const white = pixels.filter(transient);
    const area = white.length / (radius * radius);
    if (area < 1.12 || area > 2.05) return null;
    // Fit the visible diameter and crown in shaft coordinates. Check both
    // shoulders taper, excluding rectangular flashes, lines and glints.
    const side = Math.sign(white[0]!.across);
    const edges = white.map((p) => p.along);
    const left = Math.min(...edges),
      right = Math.max(...edges);
    const a = (left + right) / 2;
    const b = Math.max(...white.map((p) => side * p.across)) + 0.5 / radius - 1;
    if (
      right - left + 1 / radius < 1.55 ||
      right - left + 1 / radius > 2.25 ||
      Math.abs(a) > 0.55 ||
      b < 0.25 ||
      b > 0.85
    )
      return null;
    const crown = white.filter((p) => side * p.across - b > 0.67);
    if (
      !crown.length ||
      pixels.some(
        (p) =>
          side * p.across > 0 &&
          Math.hypot(p.along - a, side * p.across - b) < 0.7 &&
          !transient(p),
      ) ||
      crown.some((p) => Math.abs(p.along - a) > 0.78) ||
      white.some((p) => side * p.across < 0 || Math.hypot(p.along - a, side * p.across - b) > 1.12)
    )
      return null;
    const to = this.projection.ballToTable({
      x: origin.x + radius * (a * axis.x - side * b * axis.y),
      y: origin.y + radius * (a * axis.y + side * b * axis.x),
    });
    const { from, rod } = setup;
    const dt = time - setup.time;
    const speed = distance(from, to) / dt;
    if (
      dt <= 0 ||
      dt > 0.08 ||
      speed < DEFAULT_SHOT_OPTIONS.minSpeed ||
      speed > DEFAULT_SHOT_OPTIONS.maxPlausibleSpeed ||
      (to.x - from.x) * attackDirection(rod.team) <= 0
    )
      return null;
    this.pending = {
      time,
      indices: [patch.source, ...white.map((p) => p.index)],
      event: {
        kind: 'shot',
        rod,
        time: setup.time,
        from,
        to,
        bank: false,
        speedKmh: speed * 0.0036,
        trail: [
          { p: from, t: setup.time },
          { p: to, t: time },
        ],
      },
    };
    return null;
  }
}
