import type {Game, GameData, GameSet} from '../core/models';
import type {CounterEvent} from '../vision/bead-counter';
import type {Team} from '../vision/table';

type Goals = Record<Team, number>;

export interface Score {
  goals: Goals;
  /** Finished sets. */
  sets: readonly GameSet[];
  /** The counter at the table shows something else. Only the user can tell who is right. */
  conflict: {team: Team; shown: number} | null;
  /** Last number of each counter, and by how much it is off according to the user. */
  counters: Partial<Goals>;
  offsets: Partial<Goals>;
}

export type TimedCounter = CounterEvent & {time: number};

export const NO_SCORE: Score = {
  goals: {home: 0, away: 0},
  sets: [],
  conflict: null,
  counters: {},
  offsets: {},
};

/** Both teams push their beads back after a set, one after the other (s). */
const RESET_WINDOW = 90;

const other = (team: Team): Team => (team === 'home' ? 'away' : 'home');

/** A goal recognised in the picture or counted by hand. */
export function countGoal(score: Score, team: Team, delta = 1): Score {
  const goals = Math.max(0, Math.min(99, score.goals[team] + delta));
  const conflict = score.conflict?.shown === goals && score.conflict.team === team;
  return {
    ...score,
    goals: {...score.goals, [team]: goals},
    conflict: conflict ? null : score.conflict,
  };
}

export function endSet(score: Score, time: number): Score {
  const {goals, sets} = score;
  if (!goals.home && !goals.away) return score;
  return {...NO_SCORE, sets: [...sets, {...goals, time}]};
}

/**
 * The players moved beads. A goal nobody saw in the picture then counts, one that already counts
 * does not count twice. On any other difference the score stays until the user decides.
 */
export function readCounter(score: Score, {team, goals, reset}: CounterEvent, time: number): Score {
  const counters = {...score.counters, [team]: goals};
  const conflict = score.conflict?.team === other(team) ? score.conflict : null;
  const setBegan = score.sets.at(-1)?.time;
  if (!goals && setBegan !== undefined && time - setBegan < RESET_WINDOW) {
    // The other team, or an old scene of the last set that was shown again.
    return {...score, goals: {...score.goals, [team]: 0}, counters, conflict};
  }
  if (reset) return {...endSet(score, time), counters};
  const offset = score.offsets[team] ?? 0;
  const before = (score.counters[team] ?? 0) + offset;
  const shown = goals + offset;
  const counted = score.goals[team];
  if (shown === counted) return {...score, counters, conflict};
  if (shown === counted + 1 && before === counted)
    return {...countGoal(score, team), counters, conflict};
  return {...score, counters, conflict: {team, shown}};
}

/** The user takes over the number of the counter or keeps the score. */
export function settle(score: Score, takeOver: boolean): Score {
  if (!score.conflict) return score;
  const {team, shown} = score.conflict;
  if (takeOver) return {...score, goals: {...score.goals, [team]: shown}, conflict: null};
  const offset = score.goals[team] - (score.counters[team] ?? 0);
  return {...score, offsets: {...score.offsets, [team]: offset}, conflict: null};
}

/** Sets won by each team. */
export function setsWon(sets: readonly GameSet[]): Goals {
  return {
    home: sets.filter((s) => s.home > s.away).length,
    away: sets.filter((s) => s.away > s.home).length,
  };
}

/** What is stored: with sets the score of the game counts them, without it counts goals. */
export function finalScore({goals, sets}: Pick<Score, 'goals' | 'sets'>, time: number) {
  if (!sets.length) return {score: goals};
  const all = goals.home || goals.away ? [...sets, {...goals, time}] : [...sets];
  return {score: setsWon(all), sets: all};
}

/** The score of a recording, from everything recognised in it. */
export function tally(goals: NonNullable<GameData['goals']>, counters: readonly TimedCounter[]) {
  const steps = [
    ...goals.map(({team, time}) => ({time, step: (s: Score) => countGoal(s, team)})),
    ...counters.map((c) => ({time: c.time, step: (s: Score) => readCounter(s, c, c.time)})),
  ].sort((a, b) => a.time - b.time);
  const end = steps.at(-1)?.time ?? 0;
  const {score, sets} = finalScore(
    steps.reduce((score, {step}) => step(score), NO_SCORE),
    end,
  );
  return {scoreHome: score.home, scoreAway: score.away, sets};
}

/** "5:3, 2:5", empty for a game without sets. */
export function setList(sets: readonly GameSet[] = []): string {
  return sets.map((set) => `${set.home}:${set.away}`).join(', ');
}

/** The stored score after goals of a team at `time` were added or taken off. */
export function correctedScore(game: Game, team: Team, time: number, delta: number) {
  const add = (goals: number) => Math.max(0, Math.min(99, goals + delta));
  const {sets} = game.data;
  if (!sets?.length) {
    const {scoreHome, scoreAway} = game;
    return team === 'home'
      ? {score: {scoreHome: add(scoreHome), scoreAway}}
      : {score: {scoreHome, scoreAway: add(scoreAway)}};
  }
  const at = sets.findIndex((set) => time <= set.time);
  const index = at < 0 ? sets.length - 1 : at;
  const changed = sets.map((set, i) => (i === index ? {...set, [team]: add(set[team])} : set));
  return {sets: changed, score: scoreOfSets(changed)};
}

export function scoreOfSets(sets: readonly GameSet[]) {
  const {home, away} = setsWon(sets);
  return {scoreHome: home, scoreAway: away};
}
