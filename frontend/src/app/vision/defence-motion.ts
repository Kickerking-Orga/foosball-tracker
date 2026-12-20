import type {FrameResult} from './frame-analyzer';
import type {ShotEvent} from './shot-detector';
import type {TableProfile, Team} from './table';

type Role = 'goalie' | 'defense';
interface Sample {
  time: number;
  y: number;
  feet: number[];
}
export interface DefencePattern {
  role: Role;
  /** Range of the rod and confirmed direction reversals before release. */
  range: number;
  reversals: number;
  interval?: number;
  coversLine?: boolean;
}

/** Alternating extrema, with hysteresis so a one-pixel wiggle is not a reversal. */
export function movement(samples: Sample[], threshold: number) {
  let anchor = samples[0]!,
    direction = 0;
  let min = anchor.y,
    max = anchor.y;
  const turns: number[] = [];
  for (const sample of samples) {
    min = Math.min(min, sample.y);
    max = Math.max(max, sample.y);
    const delta = sample.y - anchor.y;
    if (direction && delta * direction > 0) anchor = sample;
    else if (Math.abs(delta) >= threshold) {
      if (direction) turns.push(anchor.time);
      direction = Math.sign(delta);
      anchor = sample;
    }
  }
  const spans = turns.slice(1).map((t, i) => t - turns[i]!);
  const mean = spans.reduce((sum, t) => sum + t, 0) / spans.length;
  const regular =
    spans.length >= 3 && mean >= 0.1 && spans.every((t) => Math.abs(t - mean) <= mean * 0.25);
  return {
    range: Math.round(max - min),
    reversals: turns.length,
    interval: regular ? Number(mean.toFixed(2)) : undefined,
  };
}

/** Only use observations on the defending side before the actual release.
 * Alignment is a geometric test at release, not evidence that a shot hit a figure. */
export class DefenceMotion {
  private series: Record<Role, Sample[]> = {goalie: [], defense: []};
  clear() {
    this.series = {goalie: [], defense: []};
  }
  observe(frame: FrameResult, attacker: Team) {
    for (const obs of frame.rods) {
      const role = obs.rod.role;
      if (
        obs.rod.team === attacker ||
        (role !== 'goalie' && role !== 'defense') ||
        !obs.seen.some(Boolean)
      )
        continue;
      const list = this.series[role];
      const last = list.at(-1);
      if (last && frame.time === last.time) continue;
      if (
        last &&
        (frame.time < last.time ||
          frame.time - last.time > 0.2 ||
          Math.abs(obs.figures[0]! - last.y) > 25 + 2400 * (frame.time - last.time))
      )
        list.length = 0;
      list.push({
        time: frame.time,
        y: obs.figures[0]!,
        feet: obs.raised ? [] : obs.figures.filter((_, k) => obs.seen[k]),
      });
      while (list[0]!.time < frame.time - 4) list.shift();
    }
  }
  describe(profile: TableProfile, event: ShotEvent): DefencePattern[] {
    const result: DefencePattern[] = [];
    for (const role of ['goalie', 'defense'] as const) {
      const series = this.series[role].filter(
        (s) => s.time <= event.time && s.time >= event.time - 2.5,
      );
      const last = series.at(-1);
      if (
        !last ||
        event.time - last.time > 0.12 ||
        series.length < 6 ||
        last.time - series[0]!.time < 0.35
      )
        continue;
      const rod = profile.rods.find((r) => r.team !== event.rod?.team && r.role === role)!;
      const dx = event.to.x - event.from.x;
      let coversLine: boolean | undefined;
      if (
        !event.bank &&
        Math.abs(dx) > profile.ballDiameter * 2 &&
        (rod.x - event.from.x) / dx > 0 &&
        last.feet.length
      ) {
        const y = event.from.y + ((event.to.y - event.from.y) * (rod.x - event.from.x)) / dx;
        if (
          last.feet.some(
            (f) => Math.abs(f - y) <= (profile.figure.footWidth + profile.ballDiameter) / 2,
          )
        )
          coversLine = true;
        else if (last.feet.length === rod.figures.length) coversLine = false;
      }
      result.push({role, ...movement(series, profile.ballDiameter * 0.65), coversLine});
    }
    return result;
  }
}
