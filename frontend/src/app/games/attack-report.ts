import type { Game, GameData, ReviewedLink } from '../core/models';
import { gameParts, type GamePart } from '../core/player-data';
import type { Possession } from '../vision/possession';
import { confirmedPass, isAttackShot, type PassRecord } from '../vision/scouting';
import type { Team } from '../vision/table';
import { reviewItems } from './game-review';

type Route = '2 → 5' | '2 → 3' | '5 → 3';
interface Control extends Possession {
  team: Team;
}

interface Leg {
  time: number;
  route: Route;
  pass: PassRecord;
  /** First confirmed possession after a block. A loose ball belongs to neither side. */
  rebound?: Control;
  retry?: 'same' | 'changed';
  /** An independent action after a visibility gap until explicitly linked in review. */
  review?: ReviewedLink & { kind: 'Pass' | 'Schuss'; pin: boolean; confirmed: boolean };
}

interface Attack {
  steps: Leg[];
  finish?: { time: number; scored: boolean };
  end: 'open' | 'stopped' | 'turnover' | 'shot' | 'goal';
}

interface Rebound {
  time: number;
  control?: Control;
}

function routeOf(pass: PassRecord): Route | null {
  if ((pass.fromRod ?? 'midfield') === 'midfield' && (pass.targetRod ?? 'attack') === 'attack')
    return '5 → 3';
  if (pass.fromRod === 'defense' && pass.targetRod === 'midfield') return '2 → 5';
  if (pass.fromRod === 'defense' && pass.targetRod === 'attack') return '2 → 3';
  return null;
}

// A conservative bound on loose-ball travel, then short visual gaps at one rod.
// A long, continuously observed hold is fine. Neighbouring timestamps alone are not proof.
const FIRST_CONTROL = 1.25;
const CONTROL_GAP = 0.4;
const REVIEW_WINDOW = 16;
const PIN_RELEASE_GAP = 0.18;

/** Stream times are queried in ascending order. */
function nextBoundary(times: number[]) {
  times.sort((a, b) => a - b);
  let index = 0;
  return (time: number) => {
    while (times[index] !== undefined && times[index]! <= time) index++;
    return times[index] ?? Infinity;
  };
}

/** The evidence between two consecutive actions, in stream time. */
function continuity(controls: Control[], breaks: number[], cuts: number[]) {
  controls.sort((a, b) => a.from - b.from);
  const visibilityGap = nextBoundary(breaks);
  const interruption = nextBoundary(cuts);
  let index = 0;
  return (time: number, next: number) => {
    while (controls[index] && controls[index]!.from <= time) index++;
    const cut = interruption(time);
    const stop = Math.min(cut, visibilityGap(time));
    const first = controls[index];
    if (!first || first.from >= next || first.from >= stop || first.from - time > FIRST_CONTROL)
      return { first: undefined, linked: false, review: false };

    let until = first.until;
    let pinUntil = first.pinUntil;
    let linked = next < stop;
    for (let i = index + 1; i < controls.length; i++) {
      const current = controls[i]!;
      if (current.from >= next) break;
      if (current.team !== first.team || current.role !== first.role)
        return { first, linked: false, review: false };
      if (current.from - until > CONTROL_GAP) linked = false;
      until = Math.max(until, current.until);
      pinUntil = current.pinUntil;
    }
    return {
      first,
      linked: linked && next - until <= CONTROL_GAP,
      review: next < cut && next - time <= REVIEW_WINDOW,
      // Never use an inferred pin to extend the confirmed possession.
      pin: pinUntil !== undefined && pinUntil >= next - PIN_RELEASE_GAP,
    };
  };
}

function analysePart(
  part: GamePart,
  team: Team,
  goals: NonNullable<GameData['goals']>,
  end: number,
  reviewed: ReviewedLink[],
) {
  const { teams, lineup, from } = part;
  const measured = teams.home.possessions !== undefined && teams.away.possessions !== undefined;
  const actions = reviewItems(part).filter((a) => a.time >= from && a.time < end);
  // A manually added goal has the timestamp of the release. The shot itself
  // ends the attack, so that marker must not cut off the pass leading into it.
  const scored = new Set((teams[team].shots ?? []).filter((s) => s.scored).map((s) => s.time));
  const observe = continuity(
    measured
      ? (['home', 'away'] as const).flatMap((side) =>
          (teams[side].possessions ?? []).map((p) => ({ ...p, team: side })),
        )
      : [],
    [...(teams.home.breaks ?? []), ...(teams.away.breaks ?? [])],
    [
      ...goals.filter((g) => g.team !== team || !scored.has(g.time)).map((g) => g.time),
      ...(teams.home.cuts ?? teams.home.breaks ?? []),
      ...(teams.away.cuts ?? teams.away.breaks ?? []),
      end,
    ],
  );
  const attacks: Attack[] = [];
  const rebounds: Rebound[] = [];
  let continuing: Attack | undefined;
  let uncertain = 0;

  // A pass advances exactly one attack. Never join across another event, including
  // a possible pass under review, a shot by either side or a change of position.
  for (const [i, action] of actions.entries()) {
    const { pass, time, shot } = action;
    const previous = continuing;
    continuing = undefined;
    if (action.team !== team) continue;
    const next = actions[i + 1];
    const { first, linked, review, pin } = observe(time, next?.time ?? Infinity);

    if (shot) {
      if (shot.estimated) continue;
      if (!shot.scored) rebounds.push({ time, control: first });
      if (previous && isAttackShot(shot)) {
        previous.finish = { time, scored: shot.scored };
        previous.end = shot.scored ? 'goal' : 'shot';
      }
      continue;
    }

    const route = pass && routeOf(pass);
    if (!pass || !route) continue;
    if (!confirmedPass(pass)) {
      uncertain++;
      continue;
    }
    const attack: Attack = previous ?? { steps: [], end: 'open' };
    if (!previous) attacks.push(attack);
    const prior = attack.steps.at(-1);
    const leg: Leg = { time, route, pass };
    if (prior && !prior.pass.success) {
      leg.retry = prior.route === route && prior.pass.line === pass.line ? 'same' : 'changed';
    }
    attack.steps.push(leg);

    const blocked = pass.outcome === 'blocked' || pass.outcome === 'recovered';
    if (blocked) leg.rebound = first;
    if (!pass.success && !blocked) {
      attack.end = 'stopped';
      continue;
    }
    if (first && first.team !== team) {
      attack.end = 'turnover';
      continue;
    }

    // Only the receiving row can continue. Retrying a blocked pass requires
    // observed control back on the original rod, including after a ricochet.
    const expected = pass.success ? (pass.targetRod ?? 'attack') : (pass.fromRod ?? 'midfield');
    if (first?.role !== expected || !next || next.team !== team) continue;
    const nextRole = next.pass ? (next.pass.fromRod ?? 'midfield') : (next.shot?.role ?? 'attack');
    if (nextRole !== expected) continue;
    if (linked) continuing = attack;
    else if (
      review &&
      (next.pass
        ? confirmedPass(next.pass) && routeOf(next.pass)
        : next.shot && !next.shot.estimated && isAttackShot(next.shot))
    ) {
      const confirmed = reviewed.some(
        (r) => r.team === team && r.from === time && r.to === next.time,
      );
      leg.review = {
        team,
        from: time,
        to: next.time,
        kind: next.pass ? 'Pass' : 'Schuss',
        pin: !!next.shot && !!pin,
        confirmed,
      };
      if (confirmed) continuing = attack;
    }
  }
  return {
    from,
    lineup,
    attacks,
    rebounds,
    uncertain,
    measured,
    ...summarise(attacks, rebounds, team),
  };
}

function summarise(attacks: Attack[], rebounds: Rebound[], team: Team) {
  const legs = attacks.flatMap((a) => a.steps);
  const routes = (['2 → 5', '2 → 3', '5 → 3'] as const).map((route) => {
    const starts = attacks.filter((a) => a.steps[0]!.route === route);
    const reached = (step: Route) =>
      starts.filter((a) => a.steps.some((s) => s.route === step && s.pass.success)).length;
    return {
      route,
      count: starts.length,
      midfield: reached('2 → 5'),
      attack: reached('2 → 3') + reached('5 → 3'),
      shots: starts.filter((a) => a.finish).length,
      goals: starts.filter((a) => a.finish?.scored).length,
      stopped: starts.filter((a) => a.end === 'stopped' || a.end === 'turnover').length,
      open: starts.filter((a) => a.end === 'open').length,
    };
  });
  const errors = routes
    .map(({ route }) => legs.filter((s) => s.route === route && !s.pass.success))
    .sort((a, b) => b.length - a.length)[0]!;
  const retries = (kind: Leg['retry']) => {
    const tried = legs.filter((l) => l.retry === kind);
    return { attempts: tried.length, caught: tried.filter((l) => l.pass.success).length };
  };
  return {
    routes: routes.filter((r) => r.count > 0),
    pending: legs.filter((s) => s.review && !s.review.confirmed).length,
    errors,
    same: retries('same'),
    changed: retries('changed'),
    retained: rebounds.filter((r) => r.control?.team === team).length,
    unclear: rebounds.filter((r) => !r.control).length,
  };
}

/** Rebuild from corrected events and the lineup of each segment, never from merged totals. */
export function attackReport(game: Game, team: Team) {
  const parts = gameParts(game);
  return parts.map((part, i) =>
    analysePart(
      part,
      team,
      game.data.goals ?? [],
      parts[i + 1]?.from ?? Infinity,
      game.data.reviewedLinks ?? [],
    ),
  );
}
