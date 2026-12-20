import {colorDistance, sampleColor, type FrameData, type Rgb} from './color';
import type {RodObservation} from './figure-detector';
import type {TableProjection} from './frame-analyzer';
import {distance, type Point} from './geometry';
import {contactTilt} from './occluded-ball';
import {attackDirection, maxContactReach, type TableProfile, type Team} from './table';

type Touch = {rod: number; tilt: number};

interface Contact {
  rod: number;
  figure: number;
  side: number;
  seenAt: number;
  supportedAt: number;
  y: number;
  ballY: number;
  confirmedAt?: number;
}

/** A partial disk can project beyond the toe when a tilted camera sees
 * only the far edge. Constrain just the rendered contact, never a measurement. */
export function contactPoint(profile: TableProfile, p: Point, rodIndex: number): Point {
  const rod = profile.rods[rodIndex]!;
  const limit = profile.figure.pivotToFoot - profile.ballDiameter / 2;
  const dx = p.x - rod.x;
  return Math.abs(dx) <= limit ? p : {x: rod.x + Math.sign(dx) * limit, y: p.y};
}

/** Follow a coloured ball behind the same toe. A shadow cannot acquire a
 * ball. A previously observed approach is required before considering one. */
export class PigmentPin {
  private last?: Contact;
  constructor(
    private readonly profile: TableProfile,
    private readonly projection: TableProjection,
    private readonly color?: Rgb,
  ) {}

  reset(): void {
    this.last = undefined;
  }

  /** A feint can leave the ball by the side of this foot. Retain the ball
   * position but only pose a holding foot while it can physically reach it. */
  holding(point: Point): Touch | undefined {
    const last = this.last;
    if (!last) return;
    const rod = this.profile.rods[last.rod]!;
    if (
      Math.abs(point.y - last.y) >=
      (this.profile.ballDiameter + this.profile.figure.footWidth) / 2
    )
      return;
    const tilt = contactTilt(this.profile, point.x - rod.x, point.y - last.y);
    return tilt === null ? undefined : {rod: rod.index, tilt};
  }

  supportedAt(time: number): boolean {
    return this.last?.supportedAt === time;
  }

  /** Check contact in the image as well as table coordinates. Perspective
   * can place the visible ball edge nearer to the next rod than its owner. */
  measured(
    frame: FrameData,
    rows: RodObservation[],
    teams: Record<Team, Rgb>,
    ball: Point,
    time: number,
  ): Touch | undefined {
    const previous = this.last;
    this.reset();
    const d = this.profile.ballDiameter;
    const maxReach = maxContactReach(this.profile);
    const c = this.projection.ballToImage(ball);
    const radius = (this.projection.pixelsPerMm(ball) * d) / 2;
    let result: Touch | undefined;
    let best = -Infinity;
    for (const {rod, figures, seen, raised, raisedForward} of rows) {
      const dx = ball.x - rod.x;
      if (rod.role === 'goalie' || Math.abs(dx) > maxReach) continue;
      const side = Math.sign(dx) || attackDirection(rod.team);
      if (raised && (side === attackDirection(rod.team)) !== !!raisedForward) continue;
      for (const [figure, y] of figures.entries()) {
        if (!seen[figure] || Math.abs(y - ball.y) > 0.88 * d) continue;
        const pivot = this.projection.rodToImage({x: rod.x, y});
        const gap = distance(c, pivot);
        if (gap < radius * 0.4) continue;
        const team = teams[rod.team];
        let support = 0;
        for (const offset of [0.85, 1.15, 1.5]) {
          const t = (offset * radius) / gap;
          const color = sampleColor(frame, c.x + (pivot.x - c.x) * t, c.y + (pivot.y - c.y) * t, 0);
          if (color && colorDistance(color.r, color.g, color.b, team) < 42) support++;
        }
        // A ball rolling behind a shaft can be seen until the very last
        // pixel meets the foot. A later shadow must confirm this approach.
        const nearShaft = gap <= 1.55 * radius && Math.abs(dx) < 1.9 * d;
        const same =
          previous?.rod === rod.index &&
          previous.figure === figure &&
          previous.side === side &&
          previous.confirmedAt !== undefined &&
          time - previous.confirmedAt < 0.16 &&
          Math.abs(ball.y - previous.ballY) < d;
        if (!nearShaft && support < 2 && !same) continue;
        const score = support + (same ? 3 : 0) - Math.abs(y - ball.y) / d;
        if (score <= best) continue;
        best = score;
        this.last = {
          rod: rod.index,
          figure,
          side,
          seenAt: time,
          supportedAt: time,
          y,
          ballY: ball.y,
          confirmedAt: support >= 2 ? time : same ? previous.confirmedAt : undefined,
        };
        const point = contactPoint(this.profile, ball, rod.index);
        const tilt = contactTilt(this.profile, point.x - rod.x, point.y - y);
        result =
          tilt !== null && (support >= 2 || same) && Math.abs(dx) > d / 2
            ? {rod: rod.index, tilt}
            : undefined;
      }
    }
    return result;
  }

  hidden(
    frame: FrameData,
    rows: RodObservation[],
    time: number,
    streaks: (Point & {coverage?: number})[],
  ): Point | null {
    const last = this.last;
    if (!last) return null;
    const row = rows.find((o) => o.rod.index === last.rod);
    const d = this.profile.ballDiameter;
    const y = row?.figures[last.figure];
    if (
      !row?.seen[last.figure] ||
      y === undefined ||
      time - last.supportedAt > 0.32 ||
      time - last.seenAt > 8 ||
      Math.abs(y - last.y) > 1.3 * d
    ) {
      this.reset();
      return null;
    }
    const {rod} = row;
    const height = this.profile.rodHeight - d;
    const reach =
      Math.sqrt(Math.max(0, this.profile.figure.pivotToFoot ** 2 - height ** 2)) -
      this.profile.figure.footDepth / 2;
    const p = {x: rod.x + last.side * reach, y};

    last.y = y;
    // A lateral feint can uncover a stationary ball. Keep the last
    // image-supported centre while the foot passes over it.
    if (this.contactShadow(frame, row, p, last.figure)) {
      last.supportedAt = time;
      last.ballY = p.y;
    } else {
      p.y = last.ballY;
      if (Math.abs(y - p.y) > 1.7 * d) {
        this.reset();
        return null;
      }
      if (this.contactShadow(frame, row, p, last.figure)) last.supportedAt = time;
      else if (
        streaks.some(
          (s) =>
            (s.coverage ?? 1) >= 0.65 && (s.x - p.x) * last.side > 2 * d && Math.abs(s.y - y) < d,
        )
      ) {
        // Distant defensive figures can produce their own motion streaks.
        // They are relevant only once the local shadow has disappeared.
        this.reset();
        return null;
      } else if (last.supportedAt === last.seenAt || time - last.supportedAt > 0.14) return null;
    }
    return p;
  }

  /** Under a projected shaft, a ball can disappear completely while its
   * compact contact shadow remains visible. Compare the same spot under
   * the other feet on this rod to rule out the rod's own cast shadow. */
  private contactShadow(frame: FrameData, row: RodObservation, p: Point, figure: number): boolean {
    const projection = this.projection;
    const radius = this.profile.ballDiameter / 2;
    const center = projection.ballToImage(p);
    const pivot = projection.rodToImage({x: row.rod.x, y: p.y});
    if (distance(center, pivot) > 2.1 * radius * projection.pixelsPerMm(p)) return false;
    // Very dark figures absorb most of the shadow. A red sliver that
    // remains near a measured contact is evidence even in heavy shade.
    const color = this.color;
    if (color && color.r - color.g > 40 && color.r - color.b > 55) {
      const r = radius * projection.pixelsPerMm(p);
      let count = 0;
      for (let y = Math.ceil(center.y - r); y <= center.y + r; y++) {
        for (let x = Math.ceil(center.x - r); x <= center.x + r; x++) {
          const pixel = sampleColor(frame, x, y, 0);
          if (!pixel || pixel.r < 50 || pixel.r > color.r + 50) continue;
          if (
            pixel.r - pixel.g >= 17 &&
            pixel.r - pixel.b >= 27 &&
            pixel.g - pixel.b < (pixel.r - pixel.g) * 0.85
          )
            count++;
        }
      }
      if (count >= Math.max(3, 0.29 * r * r)) return true;
    }
    const shaft =
      this.last?.confirmedAt !== undefined &&
      distance(center, pivot) < 1.1 * radius * projection.pixelsPerMm(p);
    const shade = (y: number) => {
      const ball = projection.ballToImage({x: p.x, y});
      const floor = projection.ballToImage({x: row.rod.x, y});
      const r = radius * projection.pixelsPerMm({x: p.x, y});
      const scale = r / Math.max(1, distance(ball, floor));
      const dx = (floor.x - ball.x) * scale,
        dy = (floor.y - ball.y) * scale;
      let min = 255;
      for (const s of shaft ? [0.55, 0.9, 1.18, 1.4, 1.65] : [0.55, 0.9, 1.18]) {
        const color = sampleColor(
          frame,
          ball.x + dx * s,
          ball.y + dy * s,
          Math.max(1, Math.round(r * 0.35)),
        );
        if (color) min = Math.min(min, Math.max(color.r, color.g, color.b));
      }
      return min;
    };
    const contact = shade(p.y);
    // During a feint, the foot no longer darkens the ball. Allow the
    // lighter shadow only after at least one independently confirmed frame.
    const continuing = this.last && this.last.supportedAt > this.last.seenAt;
    if (contact > (continuing ? 90 : 79)) return false;
    const differences = row.figures
      .filter((_, i) => i !== figure && row.seen[i])
      .map((y) => shade(y) - contact);
    if (!differences.length) return false;
    if (contact <= (continuing ? 85 : 68) && differences.every((delta) => delta > 38)) return true;
    // If the shaft covers the centre, projected contact and shadow
    // overlap less. Require a majority vote from at least two other feet.
    return (
      shaft &&
      differences.length >= 2 &&
      differences.filter((d) => d > (continuing ? 14 : 22)).length > differences.length / 2
    );
  }
}
