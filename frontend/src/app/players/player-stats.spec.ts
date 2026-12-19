import {describe, expect, it} from 'vitest';
import type {Game} from '../core/models';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {Scouting, type ShotRecord} from '../vision/scouting';
import {gameFigures, ratings, savesMap, START_RATING} from './player-stats';

const empty = () => new Scouting(table, 'away').snapshot();

function game(id: string, day: number, home: string, away: string, score: [number, number]): Game {
  return {
    id,
    title: id,
    playedAt: `2026-11-${String(day).padStart(2, '0')}T18:00:00.000Z`,
    format: '1v1',
    homeAttackId: home,
    homeDefenseId: home,
    awayAttackId: away,
    awayDefenseId: away,
    scoreHome: score[0],
    scoreAway: score[1],
    data: {teams: {home: {...empty(), team: 'home'}, away: empty()}},
    updatedAt: '',
    deleted: false,
  };
}

const shot = (zone: ShotRecord['zone'], line: ShotRecord['line'], scored: boolean): ShotRecord => ({
  role: 'attack',
  zone,
  setup: 'stand',
  pinned: false,
  line,
  speedKmh: 25,
  scored,
});

describe('player figures', () => {
  it('rates the winner up and the loser down by the same amount, more for an upset', () => {
    const all = ratings([game('g1', 1, 'a', 'b', [10, 5])]);
    const a = all.get('a')!.rating;
    const b = all.get('b')!.rating;
    expect(a).toBeGreaterThan(START_RATING);
    expect(a - START_RATING).toBeCloseTo(START_RATING - b, 9);
    // b, now lower rated, beats a: wins more than a won before.
    const after = ratings([game('g1', 1, 'a', 'b', [10, 5]), game('g2', 2, 'a', 'b', [3, 10])]);
    expect(after.get('b')!.rating - b).toBeGreaterThan(a - START_RATING);
    expect(after.get('a')!.history.map((h) => h.gameId)).toEqual(['g1', 'g2']);
  });

  it('lists a player’s figures game by game, oldest first, with the rating after each', () => {
    const later = game('later', 5, 'a', 'b', [10, 2]);
    later.data.teams.home.shots = [shot('near', 'straight', true), shot('far', 'straight', false)];
    const rows = gameFigures('a', [later, game('earlier', 1, 'b', 'a', [10, 9])], table);
    expect(rows.map((r) => r.game.id)).toEqual(['earlier', 'later']);
    expect(rows[1]!.goalRate).toBe(0.5);
    expect(rows[1]!.rating).toBeGreaterThan(rows[0]!.rating!);
  });

  it('counts the shots against a defender by third and line', () => {
    const cells = savesMap([
                             shot('far', 'angled', true),
                             shot('far', 'angled', false),
                             shot('near', 'straight', false),
                           ]);
    expect(cells.find((c) => c.zone === 'far' && c.line === 'angled')).toMatchObject({
                                                                                       shots: 2,
                                                                                       goals: 1,
                                                                                     });
    expect(cells.find((c) => c.zone === 'near' && c.line === 'straight')).toMatchObject({
                                                                                          shots: 1,
                                                                                          goals: 0,
                                                                                        });
  });
});
