import {expect, it} from 'vitest';
import type {Game} from '../core/models';
import {
  correctedScore,
  countGoal,
  endSet,
  finalScore,
  NO_SCORE,
  readCounter,
  settle,
  tally,
} from './score-keeper';

const beads = (goals: number, reset = false) => ({team: 'home' as const, goals, reset});

it('counts a goal once, whether the picture, the counter or both show it', () => {
  let score = countGoal(NO_SCORE, 'home');
  score = readCounter(score, beads(1), 10);
  expect(score.goals).toEqual({home: 1, away: 0});
  // Nobody saw the second goal in the picture.
  score = readCounter(score, beads(2), 40);
  expect(score.goals.home).toBe(2);
  expect(score.conflict).toBeNull();
});

it('asks on a contradiction and keeps to the answer', () => {
  // The video begins in the middle of a set.
  let score = readCounter(countGoal(NO_SCORE, 'home'), beads(4), 10);
  expect(score.goals.home).toBe(1);
  expect(score.conflict).toEqual({team: 'home', shown: 4});
  expect(settle(score, true).goals.home).toBe(4);

  score = settle(score, false);
  expect(score.conflict).toBeNull();
  score = readCounter(countGoal(score, 'home'), beads(5), 20);
  expect([score.goals.home, score.conflict]).toEqual([2, null]);
  // Corrected by hand until both agree.
  score = countGoal(readCounter(score, beads(7), 30), 'home', 2);
  expect([score.goals.home, score.conflict]).toEqual([4, null]);
});

it('begins a new set when the beads go back, once for both counters', () => {
  let score = NO_SCORE;
  for (const team of ['home', 'home', 'away'] as const) score = countGoal(score, team);
  score = readCounter(score, beads(0, true), 100);
  expect(score.goals).toEqual({home: 0, away: 0});
  expect(score.sets).toEqual([{home: 2, away: 1, time: 100}]);
  // Old scenes are shown between two sets, then the beads are back again.
  for (const [goals, time] of [
    [1, 110],
    [2, 115],
    [0, 125],
  ] as const)
    score = readCounter(score, beads(goals, !goals), time);
  score = readCounter(score, {team: 'away', goals: 0, reset: true}, 130);
  expect([score.goals, score.sets.length]).toEqual([{home: 0, away: 0}, 1]);
  score = readCounter(score, beads(1), 240);
  expect(score.goals).toEqual({home: 1, away: 0});
  score = readCounter(countGoal(score, 'away'), beads(0, true), 400);
  expect(score.sets.map(({home, away}) => [home, away])).toEqual([
    [2, 1],
    [1, 1],
  ]);
});

it('stores won sets as the score, but goals for a game without sets', () => {
  const one = countGoal(NO_SCORE, 'home');
  expect(finalScore(one, 9)).toEqual({score: {home: 1, away: 0}});
  const two = countGoal(endSet(one, 9), 'away');
  expect(finalScore(two, 20)).toEqual({
    score: {home: 1, away: 1},
    sets: [
      {home: 1, away: 0, time: 9},
      {home: 0, away: 1, time: 20},
    ],
  });
});

it('tallies a recording from its goals and what the counters showed', () => {
  const goals = [
    {team: 'home' as const, time: 10},
    {team: 'away' as const, time: 30},
  ];
  expect(tally(goals, [])).toEqual({scoreHome: 1, scoreAway: 1, sets: undefined});
  const counters = [
    {...beads(1), time: 14},
    {...beads(2), time: 20},
    {...beads(0, true), time: 25},
  ];
  expect(tally(goals, counters)).toEqual({
    scoreHome: 1,
    scoreAway: 1,
    sets: [
      {home: 2, away: 0, time: 25},
      {home: 0, away: 1, time: 30},
    ],
  });
});

it('corrects a goal in the set it was scored in, or in a game stored without sets', () => {
  const game = (sets?: object[]) => ({scoreHome: 1, scoreAway: 0, data: {sets}}) as unknown as Game;
  expect(correctedScore(game(), 'home', 5, -1)).toEqual({score: {scoreHome: 0, scoreAway: 0}});
  const sets = [
    {home: 5, away: 4, time: 100},
    {home: 2, away: 2, time: 200},
  ];
  expect(correctedScore(game(sets), 'away', 50, 2)).toEqual({
    sets: [{home: 5, away: 6, time: 100}, sets[1]],
    score: {scoreHome: 0, scoreAway: 1},
  });
});
