import {colorDistance, sampleColor, type FrameData, type Rgb} from './color';
import type {Point} from './geometry';
import type {TableProfile} from './table';

/**
 * An airborne shot may pass over the keeper and look like a goal. Sample a
 * narrow corridor beyond the end wall, in table coordinates. Only reject a
 * goal if a new patch of ball colour continues to move away from the table.
 */
export class OverRail {
  private readonly rows: {point: Point; before: Rgb}[][] = [];
  private first?: number;
  private readonly radius: number;

  constructor(
    frame: FrameData,
    profile: TableProfile,
    last: Point,
    project: (p: Point) => Point,
    private readonly ball: Rgb,
  ) {
    const d = profile.ballDiameter;
    const sign = last.x < profile.length / 2 ? -1 : 1;
    const end = sign < 0 ? 0 : profile.length;
    const center = project({x: end, y: last.y});
    const edge = project({x: end, y: last.y + d});
    this.radius = Math.max(1, Math.round(Math.hypot(edge.x - center.x, edge.y - center.y) * 0.18));
    for (let depth = 2.5; depth <= 7; depth += 0.5) {
      const row = [];
      for (let lateral = -2; lateral <= 2; lateral += 0.5) {
        const point = project({x: end + sign * depth * d, y: last.y + lateral * d});
        const before = sampleColor(frame, point.x, point.y, this.radius);
        if (before) row.push({point, before});
      }
      this.rows.push(row);
    }
  }

  escaped(frame: FrameData): boolean {
    let farthest = -1;
    for (const [depth, row] of this.rows.entries()) {
      for (const {point, before} of row) {
        const c = sampleColor(frame, point.x, point.y, this.radius);
        if (
          c &&
          colorDistance(c.r, c.g, c.b, this.ball) < 33 &&
          colorDistance(c.r, c.g, c.b, before) > 26
        ) {
          farthest = depth;
          break;
        }
      }
    }
    if (farthest < 0) return false;
    this.first ??= farthest;
    return farthest >= this.first + 2;
  }
}
