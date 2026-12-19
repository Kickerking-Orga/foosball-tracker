import {describe, expect, it} from 'vitest';
import type {Game} from '../core/models';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {Scouting} from '../vision/scouting';
import {gameScenes, sceneClock} from './scenes';

function game(): Game {
  const home = {...new Scouting(table, 'home').snapshot(), team: 'home' as const};
  const away = new Scouting(table, 'away').snapshot();
  home.shots = [
    {
      role: 'attack',
      zone: 'near',
      setup: 'stand',
      pinned: false,
      line: 'straight',
      speedKmh: 30,
      scored: true,
      time: 12,
      hold: 3,
    },
  ];
  away.openingEvents = [
    {zone: 'far', time: 5, duration: 0.8},
    {zone: 'near', time: 6, duration: 0.1},
  ];
  return {
    id: 'g',
    title: 'Spiel',
    playedAt: '2026-11-13T18:00:00.000Z',
    format: '2v2',
    homeAttackId: 'striker',
    homeDefenseId: 'defender',
    awayAttackId: null,
    awayDefenseId: 'keeper',
    scoreHome: 1,
    scoreAway: 0,
    data: {
      teams: {home, away},
      markers: [{time: 8, label: 'Ballverlust', playerId: 'striker', team: 'home'}],
      start: 2,
    },
    updatedAt: '',
    deleted: false,
  };
}

describe('scenes', () => {
  it('lists goals, gaps and markers in order, each with its player', () => {
    const scenes = gameScenes(game());
    expect(scenes.map((s) => [s.time, s.kind, s.playerId])).toEqual([
                                                                      [5, 'opening', 'keeper'],
                                                                      [8, 'marker', 'striker'],
                                                                      [12, 'goal', 'striker'],
                                                                    ]);
    expect(scenes[2]!.label).toContain('nach 3');
  });

  it('times a scene in the video, or from the start of a live game', () => {
    const live = game();
    expect(sceneClock(live, 75)).toBe('1:13');
    const video = {
      ...live,
      data: {...live.data, video: {key: 'k', name: 'v', slowMotion: 4}},
    };
    expect(sceneClock(video, 20)).toBe('1:20');
  });
});
