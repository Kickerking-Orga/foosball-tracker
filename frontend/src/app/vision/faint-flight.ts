import {sampleColor, type FrameData, type Rgb} from './color';
import type {Point} from './geometry';
import {attackDirection, goalMouth, targetGoalX, type Rod, type TableProfile} from './table';

interface Probe {
  depth: number;
  point: Point;
  image: Point;
  before: Rgb;
}

/**
 * A fast red ball can blur almost completely into green turf. Measure the
 * change in chroma along a narrow lane after a real streak at the striker.
 * Only offer the two weak samples together, when the first patch fades as
 * the second reaches the mouth. These samples never enter the ball tracker.
 */
export class FaintFlight {
  private probes: Probe[] = [];
  private middle?: {point: Point; time: number};
  private start = 0;
  private radius = 1;

  constructor(
    private readonly profile: TableProfile,
    private readonly project: (p: Point) => Point,
  ) {}

  reset(): void {
    this.probes.length = 0;
    this.middle = undefined;
  }

  observe(frame: FrameData, rod: Rod, streaks: Point[], time: number) {
    const d = this.profile.ballDiameter;
    const target = targetGoalX(this.profile, rod.team);
    const sign = attackDirection(rod.team);
    const mouth = goalMouth(this.profile);
    if (this.probes.length) {
      const dt = time - this.start;
      if (dt > 0 && dt < 0.06) {
        let middle = 0,
          near = 0,
          midDepth = 0,
          endDepth = 0;
        for (const {image, before, depth} of this.probes) {
          const c = sampleColor(frame, image.x, image.y, this.radius);
          if (!c) continue;
          const rg = c.r - c.g - (before.r - before.g);
          const rb = c.r - c.b - (before.r - before.b);
          // Exclude yellow feet, white lines and neutral brightness changes.
          if (c.r - c.b < 5 || c.r - c.b > 40 || Math.abs(rg - rb) > 10 || Math.min(rg, rb) < 6)
            continue;
          if (depth <= 2) {
            near++;
            endDepth += depth;
          } else {
            middle++;
            midDepth += depth;
          }
        }
        const at = (depth: number) => ({x: target - sign * d * depth, y: this.probes[0]!.point.y});
        if (this.middle && near >= 2 && middle <= 1) {
          const result = {middle: this.middle, end: at(endDepth / near)};
          this.reset();
          return result;
        }
        if (!this.middle && middle >= 3 && !near) {
          this.middle = {point: at(midDepth / middle), time};
          return null;
        }
      }
      this.reset();
    }
    const launch = streaks.find(
      (p) => Math.abs(p.x - rod.x) < 2 * d && p.y > mouth.min && p.y < mouth.max,
    );
    if (!launch) return null;
    const center = this.project(launch);
    const edge = this.project({x: launch.x, y: launch.y + d});
    this.radius = Math.max(1, Math.round(Math.hypot(edge.x - center.x, edge.y - center.y) * 0.18));
    this.start = time;
    for (let depth = 0.5; depth <= 6; depth += 0.5) {
      const point = {x: target - sign * depth * d, y: launch.y};
      const image = this.project(point);
      const before = sampleColor(frame, image.x, image.y, this.radius);
      if (before) this.probes.push({depth, point, image, before});
    }
    return null;
  }
}
