import {describe, expect, it} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {Scouting, type ShotRecord} from '../vision/scouting';
import type {Game, PlayerNote, ScoutedPlayer, ScoutingRecording} from './models';
import {
  gameRole,
  lineupAt,
  playerCounts,
  playerExport,
  playerShares,
  withoutPlayer,
} from './player-data';

const empty = () => new Scouting(table, 'away').snapshot();

const shot = (role: ShotRecord['role']): ShotRecord => ({
  role,
  zone: 'near',
  setup: 'stand',
  pinned: false,
  line: 'straight',
  speedKmh: 25,
  scored: false,
});

const player = (id: string, name: string): ScoutedPlayer => ({
  id,
  name,
  position: 'attack',
  createdAt: '2026-11-01T18:00:00.000Z',
  updatedAt: '2026-11-01T18:00:00.000Z',
  deleted: false,
});

/** 2 gegen 2: a and b at home (attack, defence), c and d away. */
function game(id: string): Game {
  return {
    id,
    title: id,
    playedAt: '2026-11-02T18:00:00.000Z',
    format: '2v2',
    homeAttackId: 'a',
    homeDefenseId: 'b',
    awayAttackId: 'c',
    awayDefenseId: 'd',
    scoreHome: 10,
    scoreAway: 7,
    data: {
      teams: {
        home: {...empty(), team: 'home', shots: [shot('attack'), shot('goalie')]},
        away: empty(),
      },
      markers: [
        {time: 12, label: 'Fehler', playerId: 'a', team: 'home'},
        {time: 30, label: 'Starker Block', playerId: 'b', team: 'home'},
      ],
    },
    updatedAt: '',
    deleted: false,
  };
}

const note = (id: string, playerId: string, deleted = false): PlayerNote => ({
  id,
  playerId,
  gameId: null,
  kind: 'weakness',
  area: 'Pass 5→3',
  text: `Notiz ${id}`,
  source: 'manual',
  insightKey: null,
  createdAt: '2026-11-03T18:00:00.000Z',
  updatedAt: '2026-11-03T18:00:00.000Z',
  deleted,
});

const recording = (id: string, playerId: string | null): ScoutingRecording => ({
  id,
  playerId,
  title: `${id}.mp4`,
  team: 'away',
  savedAt: '2026-11-04T18:00:00.000Z',
  data: empty(),
  updatedAt: '2026-11-04T18:00:00.000Z',
  deleted: false,
});

describe('player data', () => {
  it('exports only what concerns the player: their notes, recordings, rods and markers', () => {
    const data = playerExport(
      player('a', 'Anna'),
      [recording('r1', 'a'), recording('r2', 'c'), recording('r3', null)],
      [game('g1'), {...game('g2'), homeAttackId: 'x', homeDefenseId: 'x'}],
      [note('n1', 'a'), note('n2', 'b'), note('n3', 'a', true)],
      '2026-11-14T12:00:00.000Z',
    );
    expect(data.player).toMatchObject({id: 'a', name: 'Anna'});
    expect(data.notes.map((n) => n.text)).toEqual(['Notiz n1']);
    expect(data.recordings.map((r) => r.id)).toEqual(['r1']);
    // g2 does not name the player in its lineup, but its markers still do.
    expect(data.games.map((g) => g.id)).toEqual(['g1', 'g2']);
    const [g1, g2] = data.games;
    expect(g1).toMatchObject({team: 'home', positions: {attack: true, defense: false}});
    // Only the shots of the player's own rods, not the goalie shot of the teammate.
    expect(g1!.counts.shots?.map((s) => s.role)).toEqual(['attack']);
    expect(g1!.markers).toEqual([{time: 12, label: 'Fehler'}]);
    expect(g2!.counts.shots).toEqual([]);
    expect(JSON.stringify(data)).not.toContain('Starker Block');
  });

  it('takes a player out of a game: open position, no markers, score and counts kept', () => {
    const cleared = withoutPlayer(game('g1'), 'a')!;
    expect(cleared.homeAttackId).toBeNull();
    expect(cleared.homeDefenseId).toBe('b');
    expect(cleared.data.markers!.map((m) => m.playerId)).toEqual(['b']);
    expect(cleared.scoreHome).toBe(10);
    expect(cleared.data.teams.home.shots).toHaveLength(2);
    expect(withoutPlayer(game('g1'), 'nobody')).toBeNull();
  });

  it('clears both positions of a player in 1 gegen 1', () => {
    const single = {...game('g1'), format: '1v1' as const, homeDefenseId: 'a'};
    const cleared = withoutPlayer(single, 'a')!;
    expect([cleared.homeAttackId, cleared.homeDefenseId]).toEqual([null, null]);
  });

  it('gives each player the counts of the stretch they played after a position swap', () => {
    // a starts in attack and b in defence; after 10 s they swap.
    const stretch = (attackTime: number, goalieTime: number) => ({
      home: {
        ...empty(),
        team: 'home' as const,
        shots: [
          {...shot('attack'), time: attackTime},
          {...shot('goalie'), time: goalieTime},
        ],
      },
      away: {...empty(), shots: [{...shot('attack'), time: attackTime + 1}]},
    });
    const g: Game = {
      ...game('g1'),
      data: {
        teams: stretch(0, 0),
        segments: [
          {from: 0, swapped: [], teams: stretch(5, 6)},
          {from: 10, swapped: ['home'], teams: stretch(20, 21)},
        ],
      },
    };
    expect(gameRole(g, 'a')).toEqual({team: 'home', positions: {attack: true, defense: true}});
    expect(lineupAt(g, 25)).toMatchObject({homeAttackId: 'b', homeDefenseId: 'a'});
    expect(lineupAt(g, 3)).toMatchObject({homeAttackId: 'a', homeDefenseId: 'b'});
    const shares = playerShares(g, 'a');
    expect(shares.map((s) => s.positions)).toEqual([
                                                     {attack: true, defense: false},
                                                     {attack: false, defense: true},
                                                   ]);
    const counts = playerCounts(g, 'a')!;
    expect(counts.own.shots!.map((s) => s.time)).toEqual([5, 21]);
    // Only the shots a faced as defender, in the second stretch.
    expect(counts.opponent!.shots!.map((s) => s.time)).toEqual([21]);
  });
});
