import { distance, type Point } from './geometry';
import { DEFAULT_SHOT_OPTIONS, goalLineCrossing, type ShotEvent } from './shot-detector';
import {
  attackDirection,
  controllingRod,
  goalMouth,
  targetGoalX,
  type Rod,
  type TableProfile,
} from './table';

interface Sample {
  point: Point;
  time: number;
}

/**
 * After a pin the only evidence may be two short streaks. Keep these out of the
 * ordinary tracker: a single highlight must never create a ball, lane or goal.
 */
export class GoalFlight {
  private setup: { rod: Rod; time: number } | null = null;
  private trail: Sample[] = [];

  constructor(private readonly profile: TableProfile) {}

  reset(): void {
    this.setup = null;
    this.trail = [];
  }

  /** A partially visible held ball can identify the releasing rod after a seek. */
  setSetup(rod: Rod, time: number): void {
    if (this.setup?.rod.index !== rod.index) this.trail = [];
    this.setup = { rod, time };
  }

  observe(ball: Point | null, streaks: Point[], time: number): ShotEvent | null {
    if (ball) {
      this.reset();
      const rod = controllingRod(this.profile, ball.x, this.profile.figure.pivotToFoot);
      if (rod) this.setup = { rod, time };
      return null;
    }
    const setup = this.setup && time - this.setup.time <= 12 ? this.setup : null;
    this.trail = this.trail.filter((s) => time - s.time <= 0.22);
    const mouth = goalMouth(this.profile);
    const diameter = this.profile.ballDiameter;
    for (const to of streaks) {
      const outside = Math.max(mouth.min - to.y, to.y - mouth.max);
      if (outside > 2.5 * diameter) continue;
      if (Math.min(to.x, this.profile.length - to.x) > 3.5 * diameter) continue;
      for (const start of this.trail) {
        const { point: from } = start;
        const dt = time - start.time;
        const dx = to.x - from.x;
        if (dt <= 0 || Math.abs(dx) < 2 * diameter || Math.abs(to.y - from.y) > Math.abs(dx) * 0.8)
          continue;
        const speed = distance(from, to) / dt;
        if (speed < DEFAULT_SHOT_OPTIONS.minSpeed || speed > DEFAULT_SHOT_OPTIONS.maxPlausibleSpeed)
          continue;
        // A seek into a pinned shot can omit the last sharp ball. Only a long
        // multi-frame flight with a plausible launch can stand on its own.
        const path = this.intermediateSamples(start, to, dt);
        let rod = setup?.rod;
        if (!rod) {
          if (Math.abs(dx) < this.profile.length / 2 || path.length < 4) continue;
          rod = this.profile.rods.find(
            (r) =>
              attackDirection(r.team) === Math.sign(dx) && Math.abs(r.x - from.x) <= 3 * diameter,
          );
          if (!rod) continue;
        }
        // A midfield interception can change possession between the last sharp frame
        // and the first streak. Require an actual release beside the other five-bar.
        if (rod.role === 'midfield' && Math.sign(dx) !== attackDirection(rod.team)) {
          const other = controllingRod(this.profile, from.x, this.profile.figure.pivotToFoot);
          if (other?.role !== 'midfield' || !setup || time - setup.time > 0.6) continue;
          rod = other;
        }
        const crossing = goalLineCrossing(this.profile, rod, from, to);
        if (crossing === null) continue;
        const target = targetGoalX(this.profile, rod.team);
        if (
          Math.abs(to.x - target) > 3.5 * diameter ||
          Math.abs(from.x - target) > Math.abs(rod.x - target) + diameter
        )
          continue;
        // A clear miss is still a shot. Require an extra observation, a recent
        // release and an endpoint by the wall, safely clear of either post.
        const miss = Math.max(mouth.min - crossing, crossing - mouth.max);
        if (outside > 0 || miss > 0) {
          if (
            rod.role !== 'attack' ||
            !setup ||
            time - setup.time > 0.35 ||
            outside <= 0 ||
            miss <= diameter / 2 ||
            miss > 2.5 * diameter ||
            Math.abs(to.x - target) > 2 * diameter ||
            Math.abs(dx) < 3.5 * diameter ||
            !path.length
          )
            continue;
        }
        if (rod.role === 'attack') {
          if (dt > 0.06) continue;
          // A foot uncovering a held ball and a moving keeper exposing the goal
          // lip can produce two unrelated flashes, particularly at low frame
          // rates. A first sample still within the foot's reach needs a third
          // observation on the trajectory to establish that the ball left.
          if (!path.length && Math.abs(from.x - rod.x) < this.profile.figure.pivotToFoot) continue;
          // A moving keeper uncovers bright parts of the goal lip. Two streaks
          // alone must overlap laterally there, otherwise a diagonal needs
          // an intermediate observation that supports the change of lane.
          if (
            !path.length &&
            Math.abs(to.x - target) < diameter &&
            Math.abs(to.y - from.y) > diameter
          )
            continue;
        } else if (Math.abs(from.x - rod.x) > this.profile.length / 4 || path.length < 2) continue;
        this.reset();
        return {
          kind: 'shot',
          time: start.time,
          rod,
          from,
          to,
          bank: false,
          trail: [start, ...path, { point: to, time }].map((s) => ({ p: s.point, t: s.time })),
          speedKmh: speed * 0.0036,
        };
      }
    }
    for (const point of streaks) this.trail.push({ point, time });
    return null;
  }

  /** Keep one measured streak per frame, closest to the candidate trajectory. */
  private intermediateSamples(start: Sample, to: Point, duration: number): Sample[] {
    const from = start.point;
    const path: Sample[] = [];
    for (const sample of this.trail) {
      const fraction = (sample.time - start.time) / duration;
      if (fraction <= 0 || fraction >= 1) continue;
      const expected = {
        x: from.x + fraction * (to.x - from.x),
        y: from.y + fraction * (to.y - from.y),
      };
      if (distance(expected, sample.point) > 1.5 * this.profile.ballDiameter) continue;
      const last = path.at(-1);
      if (last?.time === sample.time) {
        if (distance(expected, sample.point) < distance(expected, last.point))
          path[path.length - 1] = sample;
      } else path.push(sample);
    }
    return path;
  }
}
