import {describe, expect, it} from 'vitest';
import type {GameData} from '../core/models';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {Scouting, type ShotRecord} from '../vision/scouting';
import {editGameData, reviewItems, reviewLink} from './game-review';

const empty = (team: 'home' | 'away') => new Scouting(table, team).snapshot();

const shot = (time: number, scored = false): ShotRecord => ({
  role: 'attack',
  zone: 'near',
  setup: 'stand',
  pinned: false,
  line: 'straight',
  speedKmh: 25,
  scored,
  time,
});

function data(): GameData {
  return {
    teams: {
      home: {...empty('home'), shots: [shot(5), shot(9, true)]},
      away: {
        ...empty('away'),
        passes: [{from: 'middle', line: 'straight', zone: 'middle', success: false, time: 7}],
      },
    },
  };
}

describe('game review', () => {
  it('keeps confirmations reversible and drops them when a linked event is removed', () => {
    const link = {team: 'home', from: 4, to: 5} as const;
    const save = (g: GameData) => reviewLink(g, {...link, confirmed: true});
    const game = save(save(data()));
    expect(game.reviewedLinks).toEqual([link]);
    expect(reviewLink(game, {...link, confirmed: false}).reviewedLinks).toEqual([]);
    const action = {kind: 'shot', team: 'home', time: 5} as const;
    expect(editGameData(game, action, {action: 'goal', scored: true}).reviewedLinks).toEqual([link]);
    expect(editGameData(game, action, {action: 'remove'}).reviewedLinks).toEqual([]);
  });

  it('preserves the next goal when a nearby miss is removed',()=>{
    const g=data();
    g.teams.home.shots=[shot(1),shot(2,true)];
    g.goals=[{team:'home',time:2.1}];
    const remove=(time:number)=>editGameData(g,{kind:'shot',team:'home',time},{action:'remove'});
    expect(remove(1).goals).toEqual(g.goals);
    expect(remove(2).goals).toEqual([]);
  });

  it('lists the shots and passes with a time, in order', () => {
    expect(reviewItems(data()).map((i) => `${i.kind} ${i.team} ${i.time}`)).toEqual([
                                                                                      'shot home 5',
                                                                                      'pass away 7',
                                                                                      'shot home 9',
                                                                                    ]);
  });

  it('removes a shot that was none and corrects goal, rod and pass', () => {
    const removed = editGameData(
      data(),
      {kind: 'shot', team: 'home', time: 5},
      {action: 'remove'},
    );
    expect(removed.teams.home.shots!.map((s) => s.time)).toEqual([9]);

    const noGoal = editGameData(
      data(),
      {kind: 'shot', team: 'home', time: 9},
      {action: 'goal', scored: false},
    );
    expect(noGoal.teams.home.shots![1]!.scored).toBe(false);

    const goalie = editGameData(
      data(),
      {kind: 'shot', team: 'home', time: 5},
      {action: 'role', role: 'goalie'},
    );
    expect(goalie.teams.home.shots![0]!.role).toBe('goalie');

    const arrived = editGameData(
      data(),
      {kind: 'pass', team: 'away', time: 7},
      {action: 'success', success: true},
    );
    expect(arrived.teams.away.passes[0]!.success).toBe(true);
    // The rest stays as it was.
    expect(arrived.teams.home).toEqual(data().teams.home);
  });

  it('corrects the stretch after a position swap and adds the game up again', () => {
    const before = {home: {...empty('home'), shots: [shot(5)]}, away: empty('away')};
    const after = {home: {...empty('home'), shots: [shot(20)]}, away: empty('away')};
    const swapped: GameData = {
      teams: {home: {...empty('home'), shots: [shot(5), shot(20)]}, away: empty('away')},
      segments: [
        {from: 0, swapped: [], teams: before},
        {from: 10, swapped: ['home'], teams: after},
      ],
    };
    const edited = editGameData(
      swapped,
      {kind: 'shot', team: 'home', time: 20},
      {action: 'goal', scored: true},
    );
    expect(edited.segments![0]!.teams.home.shots![0]!.scored).toBe(false);
    expect(edited.segments![1]!.teams.home.shots![0]!.scored).toBe(true);
    expect(edited.teams.home.shots!.map((s) => [s.time, s.scored])).toEqual([
                                                                              [5, false],
                                                                              [20, true],
                                                                            ]);
  });
});
