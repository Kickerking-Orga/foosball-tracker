import type { FrameData } from './color';
import { FaintFlight } from './faint-flight';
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
  point: Point & { coverage?: number };
  time: number;
}

/**
 * After a pin the only evidence may be two short streaks. Keep these out of the
 * ordinary tracker: a single highlight must never create a ball, lane or goal.
 */
export class GoalFlight {
  private recent: Sample[] = [];
  private setup: { rod: Rod; time: number } | null = null;
  /** Last sharp measurement: where the shot started. */
  private launch: Sample | null = null;
  private trail: Sample[] = [];

  private readonly faint?: FaintFlight;

  constructor(
    private readonly profile: TableProfile,
    project?: (p: Point) => Point,
  ) {
    if (project) this.faint = new FaintFlight(profile, project);
  }

  reset(): void {
    this.faint?.reset();
    this.recent = [];
    this.setup = null;
    this.launch = null;
    this.trail = [];
  }

  /** A partially visible held ball can identify the releasing rod after a seek. */
  setSetup(rod: Rod, time: number): void {
    if (this.setup?.rod.index !== rod.index) {
      this.trail = [];
      this.faint?.reset();
    }
    this.setup = { rod, time };
  }

  observe(
    ball: Point | null,
    streaks: (Point & { coverage?: number })[],
    time: number,
    chromatic = false,
    redFrame?: FrameData,
  ): ShotEvent | null {
    if (ball) {
      this.faint?.reset();
      this.trail = [];
      this.setup = null;
      this.launch = { point: ball, time };
      if (chromatic) {
        this.recent = this.recent.filter((s) => time - s.time <= 0.08 && time > s.time);
        this.recent.push({ point: ball, time });
      } else this.recent = [];
      const rod = controllingRod(this.profile, ball.x, this.profile.figure.pivotToFoot);
      if (rod) this.setup = { rod, time };
      return null;
    }
    const setup = this.setup && time - this.setup.time <= 12 ? this.setup : null;
    // A clearance can cover almost the entire table before the last streak.
    // Keep the launch through that flight, without matching isolated flashes
    // across the longer interval.
    const window = chromatic ? 0.32 : 0.22;
    this.trail = this.trail.filter((s) => time - s.time <= window);
    if (redFrame && setup?.rod.role === 'attack' && time - setup.time <= 0.25) {
      const faint = this.faint?.observe(redFrame, setup.rod, streaks, time);
      if (faint) {
        this.trail.push(faint.middle);
        streaks = [...streaks, faint.end];
      }
    } else this.faint?.reset();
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
        if (dt > 0.22) {
          if (path.length < 4 || Math.abs(dx) < this.profile.length / 2) continue;
          const times = [start.time, ...path.map((sample) => sample.time), time];
          if (times.some((t, i) => i > 0 && t - times[i - 1]! > 0.1)) continue;
        }
        let rod = setup?.rod;
        // An uninterrupted long trail can overrule a stale possession hint.
        if (
          chromatic &&
          Math.abs(dx) > this.profile.length / 2 &&
          path.length >= 4 &&
          rod &&
          Math.sign(dx) !== attackDirection(rod.team)
        )
          rod = undefined;
        // Motion blur can split a single fast shot across a shaft. Require
        // two aligned fragments, a separate arrival inside the mouth and
        // at least four diameters of travel, never just a pair of flashes.
        const split =
          outside <= 0 &&
          dt <= 0.04 &&
          Math.abs(dx) >= 4 * diameter &&
          Math.abs(to.y - from.y) < diameter &&
          this.trail.some(
            (s) =>
              s.time === start.time &&
              Math.abs(s.point.y - from.y) < diameter / 2 &&
              (s.point.x - from.x) / dx > 0.25 &&
              (s.point.x - from.x) / dx < 0.75,
          );
        if (!rod) {
          // A rapid release under the shaft can hide the stationary ball.
          // Four consecutive pigment observations can establish a short shot.
          const release =
            chromatic &&
            path.length >= 2 &&
            dt < 0.09 &&
            Math.abs(dx) > 5 * diameter &&
            Math.min(to.x, this.profile.length - to.x) < 2 * diameter;
          const hiddenRelease =
            chromatic &&
            split &&
            Math.abs(to.y - from.y) < diameter / 2 &&
            Math.min(to.x, this.profile.length - to.x) < 1.6 * diameter;
          if (
            !release &&
            !hiddenRelease &&
            (Math.abs(dx) < this.profile.length / 2 || path.length < 4)
          )
            continue;
          rod = this.profile.rods.find(
            (r) =>
              attackDirection(r.team) === Math.sign(dx) &&
              (hiddenRelease
                ? r.role === 'attack' &&
                  (from.x - r.x) * dx > 0 &&
                  Math.abs(r.x - from.x) < 6 * diameter
                : Math.abs(r.x - from.x) <= 3 * diameter),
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
          Math.abs(from.x - target) >
            Math.abs(rod.x - target) +
              (chromatic && path.length >= 2 ? this.profile.figure.pivotToFoot : diameter)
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
        // The resting ball a moment before counts as the third observation on the line.
        const seen = path.length > 0 || this.launched(start, to, time, diameter);
        if (rod.role === 'attack') {
          if (dt > 0.06) continue;
          // A foot uncovering the penalty line and the keeper exposing
          // the goal lip can line up perfectly. Two tiny white patches
          // without a single intervening observation do not prove a shot.
          if (
            !chromatic &&
            !seen &&
            Math.abs(to.x - target) < diameter &&
            (from.coverage ?? 1) < 0.5 &&
            (to.coverage ?? 1) < 0.5
          )
            continue;
          // A foot uncovering a held ball and a moving keeper exposing the goal
          // lip can produce two unrelated flashes, particularly at low frame
          // rates. A first sample still within the foot's reach needs a third
          // observation on the trajectory to establish that the ball left.
          if (
            !path.length &&
            Math.abs(from.x - rod.x) < this.profile.figure.pivotToFoot &&
            !(split && setup && time - setup.time < 0.09)
          )
            continue;
          // A moving keeper uncovers bright parts of the goal lip. Two streaks
          // alone must overlap laterally there, otherwise a diagonal needs
          // an intermediate observation that supports the change of lane.
          if (
            !path.length &&
            (Math.abs(to.x - target) < diameter ||
              (chromatic && setup && time - setup.time > 0.6)) &&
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
    if (chromatic) {
      for (const point of streaks) {
        if ((point.coverage ?? 0) < 0.65) continue;
        const shot = this.directArrival(point, time) ?? this.lateralRelease(point, time);
        if (!shot) continue;
        this.reset();
        return shot;
      }
    }
    for (const point of streaks) this.trail.push({ point, time });
    return null;
  }

  /** The ball lay on the line of both streaks and left at a matching speed. */
  private launched(start: Sample, to: Point, time: number, diameter: number): boolean {
    const { launch } = this;
    if (!launch || start.time <= launch.time || start.time - launch.time > 0.05) return false;
    const a = { x: start.point.x - launch.point.x, y: start.point.y - launch.point.y };
    const b = { x: to.x - start.point.x, y: to.y - start.point.y };
    const first = Math.hypot(a.x, a.y);
    const second = Math.hypot(b.x, b.y);
    const ratio = first / (start.time - launch.time) / (second / (time - start.time));
    return (
      Math.min(first, second) > 2 * diameter &&
      ratio > 0.5 &&
      ratio < 2 &&
      a.x * b.x + a.y * b.y > 0.97 * first * second
    );
  }

  /** During a pull shot the coloured ball can show as a sequence of small
   * moving edges under the same shaft, then reappear at the goal. Require a
   * sustained sideways roll ending in that lane, not just a flash at a foot. */
  private lateralRelease(to: Point, time: number): ShotEvent | null {
    const d = this.profile.ballDiameter;
    const mouth = goalMouth(this.profile);
    if (to.y <= mouth.min || to.y >= mouth.max) return null;
    const rod = this.profile.rods.find(
      (r) => r.role === 'attack' && Math.abs(targetGoalX(this.profile, r.team) - to.x) < d,
    );
    if (!rod) return null;
    const roll = this.trail.filter(
      (s) =>
        time - s.time <= 0.15 &&
        Math.abs(s.point.x - rod.x) < this.profile.figure.pivotToFoot &&
        (s.point.coverage ?? 0) >= 0.15,
    );
    const release = roll.at(-1);
    if (!release || roll.length < 4) return null;
    const from = release.point;
    const dt = time - release.time;
    if (dt <= 0 || dt > 0.06 || Math.abs(to.y - from.y) > d / 2) return null;
    const speed = distance(from, to) / dt;
    if (speed < DEFAULT_SHOT_OPTIONS.minSpeed || speed > DEFAULT_SHOT_OPTIONS.maxPlausibleSpeed)
      return null;
    const span = from.y - roll[0]!.point.y;
    if (Math.abs(span) < d || !roll.some((s) => (s.point.coverage ?? 0) >= 0.4)) return null;
    for (let i = 1; i < roll.length; i++) {
      const prev = roll[i - 1]!, next = roll[i]!;
      const step = next.point.y - prev.point.y;
      if (
        next.time <= prev.time || next.time - prev.time > 0.04 ||
        step * span <= 0 || Math.abs(step) > d ||
        Math.abs(prev.point.x - from.x) > d / 2
      ) return null;
    }
    return {
      kind: 'shot', time: release.time, rod, from, to, bank: false,
      trail: [{ p: from, t: release.time }, { p: to, t: time }],
      speedKmh: speed * 0.0036,
    };
  }

  /** A sharp ball can turn into a single long smear between the attacking
   * row and the goal. Require two recent direct measurements at the launch,
   * and a ball-sized patch of new pigment in line with them by the keeper. */
  private directArrival(to: Point, time: number): ShotEvent | null {
    const last = this.recent.at(-1);
    if (!last || time - last.time > 0.045 || time <= last.time) return null;
    const d = this.profile.ballDiameter;
    const mouth = goalMouth(this.profile);
    if (to.y < mouth.min || to.y > mouth.max) return null;
    const rod = this.profile.rods.find(
      (r) => r.role === 'attack' && Math.abs(to.x - targetGoalX(this.profile, r.team)) < 3 * d,
    );
    if (!rod) return null;
    const sign = attackDirection(rod.team);
    for (let i = this.recent.length - 2; i >= 0; i--) {
      const start = this.recent[i]!;
      const from = start.point;
      if (time - start.time > 0.08) break;
      if (
        Math.abs(rod.x - from.x) > this.profile.figure.pivotToFoot ||
        sign * (to.x - from.x) < 4 * d ||
        Math.abs(from.y - to.y) > d ||
        this.recent
          .slice(i + 1)
          .some(
            ({ point }, k) =>
              Math.abs(point.y - to.y) > d ||
              sign * (point.x - this.recent[i + k]!.point.x) < -d / 2 ||
              sign * (to.x - point.x) < d,
          )
      )
        continue;
      const crossing = goalLineCrossing(this.profile, rod, from, to);
      if (crossing === null || crossing < mouth.min || crossing > mouth.max) continue;
      const speed = distance(from, to) / (time - start.time);
      if (speed < DEFAULT_SHOT_OPTIONS.minSpeed || speed > DEFAULT_SHOT_OPTIONS.maxPlausibleSpeed)
        continue;
      const path = this.intermediateSamples(last, to, time - last.time);
      const trail = [...this.recent.slice(i), ...path, { point: to, time }].map((s) => ({
        p: s.point,
        t: s.time,
      }));
      return {
        kind: 'shot',
        time: start.time,
        rod,
        from,
        to,
        bank: false,
        trail,
        speedKmh: speed * 0.0036,
      };
    }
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
