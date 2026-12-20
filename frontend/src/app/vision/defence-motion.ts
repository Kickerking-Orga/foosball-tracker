import type {FrameResult} from './frame-analyzer';
import type {ShotEvent} from './shot-detector';
import type {Rod, TableProfile, Team} from './table';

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
  /** 20 steps ending at release. + / - are changes in table y, . is still, ? is missing. */
  steps?: string;
  /** 21 snapshots of the projected line. x covered, . clear, ? uncertain. */
  coverage?: string;
}

export const DEFENCE_STEP = 0.1;
const STEPS = 20;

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
    spans.length >= 3 &&
    mean >= 0.1 &&
    spans.every((t) => Math.abs(t - mean) <= mean * 0.25) &&
    // A once regular movement that stopped well before release is no longer a beat.
    samples.at(-1)!.time - turns.at(-1)! <= mean * 1.6;
  return {
    range: Math.round(max - min),
    reversals: turns.length,
    interval: regular ? Number(mean.toFixed(2)) : undefined,
  };
}

/** Use the same clock for both rods, also when a figure disappears for a few frames. */
function snapshots(series: Sample[], time: number) {
  let i = 0;
  return Array.from({length: STEPS + 1}, (_, k) => {
    const t = time - (STEPS - k) * DEFENCE_STEP;
    while (i + 1 < series.length && series[i + 1]!.time <= t) i++;
    const before = series[i]!;
    const after = series[i + 1];
    const nearest = after && after.time - t < t - before.time ? after : before;
    return Math.abs(nearest.time - t) <= 0.045 ? nearest : null;
  });
}

/** Project the same observed trajectory backwards for comparison. An early window is
 * counterfactual, not a reconstruction of where the player would have aimed then. */
function projectedLine(profile: TableProfile, rod: Rod, event: ShotEvent) {
  const dx = event.to.x - event.from.x;
  const along = rod.x - event.from.x;
  if (event.bank || Math.abs(dx) < 2 * profile.ballDiameter || along / dx <= 0) return;
  const dy = (event.to.y - event.from.y) * (along / dx);
  // Do not extend an ambiguous deflection or a short streak all the way to the keeper.
  if (along / dx > 2.5) return;
  const h = event.heading;
  if (
    h &&
    Math.abs(h.x) >= profile.ballDiameter &&
    Math.abs(dy - (h.y * along) / h.x) > profile.ballDiameter
  )
    return;
  return event.from.y + dy;
}

function traces(profile: TableProfile, rod: Rod, event: ShotEvent, series: Sample[]) {
  const samples = snapshots(series, event.time);
  const steps = samples
    .slice(1)
    .map((current, i) => {
      const prior = samples[i];
      if (!current || !prior || current.time - prior.time > 0.15) return '?';
      const dy = current.y - prior.y;
      return Math.abs(dy) < 0.4 * profile.ballDiameter ? '.' : dy > 0 ? '+' : '-';
    })
    .join('');
  const y = projectedLine(profile, rod, event);
  if (y === undefined) return {steps};
  const radius = (profile.figure.footWidth + profile.ballDiameter) / 2;
  const margin = 0.12 * profile.ballDiameter;
  const coverage = samples
    .map((s) => {
      if (!s || !s.feet.length) return '?';
      const gap = Math.min(...s.feet.map((foot) => Math.abs(foot - y))) - radius;
      if (gap < -margin) return 'x';
      return gap > margin && s.feet.length === rod.figures.length ? '.' : '?';
    })
    .join('');
  const end = coverage.at(-1);
  return {steps, coverage, coversLine: end === 'x' ? true : end === '.' ? false : undefined};
}

/** Only use observations on the defending side before the actual release.
 * Alignment is a geometric test at release, not evidence that a shot hit a figure. */
export class DefenceMotion {
  private series: Record<Role, Sample[]> = {goalie: [], defense: []};
  clear() {
    this.series = {goalie: [], defense: []};
  }
  observe(frame: FrameResult, attacker: Team) {
    if (frame.outsideView) {
      this.clear();
      return;
    }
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
      const rod = profile.rods.find((r) => r.team !== event.rod?.team && r.role === role);
      if (!rod || !event.rod) continue;
      result.push({
        role,
        ...movement(series, profile.ballDiameter * 0.65),
        ...traces(profile, rod, event, series),
      });
    }
    return result;
  }
}
