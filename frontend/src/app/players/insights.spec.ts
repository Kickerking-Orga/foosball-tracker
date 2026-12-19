import {describe, expect, it} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {Scouting, type ScoutingData, type ShotRecord} from '../vision/scouting';
import type {RodRole} from '../vision/table';
import {findInsights, gameNotes, insightEvidence} from './insights';

const empty = (): ScoutingData => new Scouting(table, 'away').snapshot();

const shot = (
  role: RodRole,
  zone: ShotRecord['zone'],
  scored: boolean,
  speedKmh = 25,
): ShotRecord => ({
  role,
  zone,
  setup: 'stand',
  pinned: false,
  line: 'straight',
  speedKmh,
  scored,
});

describe('insights', () => {
  it('finds a striker who scores often but always shoots at the same third', () => {
    const data = {
      ...empty(),
      shots: [1, 2, 3, 4, 5, 6].map((i) => shot('attack', 'near', i % 2 === 0)),
    };
    const found = findInsights(data, {attack: true, defense: false}, null, table);
    expect(found).toContainEqual(
      expect.objectContaining({key: 'attack-goal-rate', kind: 'strength'}),
    );
    expect(found).toContainEqual(
      expect.objectContaining({key: 'attack-predictable', kind: 'weakness'}),
    );
  });

  it('says nothing about a player with too few scenes', () => {
    const data = {...empty(), shots: [shot('attack', 'near', true), shot('attack', 'far', true)]};
    expect(findInsights(data, {attack: true, defense: true}, null, table)).toEqual([]);
  });

  it('credits a defender for the other team’s shots that did not go in', () => {
    const opponent = {
      ...empty(),
      shots: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => shot('attack', 'middle', i === 1)),
    };
    const found = findInsights(empty(), {attack: false, defense: true}, opponent, table);
    expect(found).toContainEqual(
      expect.objectContaining({key: 'defense-conceded', kind: 'strength', area: 'Abwehr'}),
    );
  });

  it('gives each player of a game what was found for the rods they played', () => {
    const home = {
      ...empty(),
      team: 'home' as const,
      shots: [1, 2, 3, 4, 5].map(() => shot('attack', 'far', true, 35)),
    };
    const away = {
      ...empty(),
      shots: [1, 2, 3, 4, 5].map(() => shot('goalie', 'near', false)),
    };
    const notes = gameNotes(
      {
        homeAttackId: 'striker',
        homeDefenseId: 'defender',
        awayAttackId: 'other',
        awayDefenseId: 'other',
        data: {teams: {home, away}},
      },
      table,
    );
    const of = (id: string) => notes.filter((n) => n.playerId === id).map((n) => n.insightKey);
    expect(of('striker')).toEqual(
      expect.arrayContaining(['attack-goal-rate', 'attack-speed', 'attack-predictable']),
    );
    // The home defender let none of the away shots in; the away player plays all rods.
    expect(of('defender')).toEqual(['defense-conceded']);
    expect(of('other')).toContain('defense-conceded');
  });

  it('says how sure a finding is from how many scenes it rests on', () => {
    const few = {...empty(), shots: [1, 2, 3, 4, 5].map((i) => shot('attack', 'near', i <= 4))};
    const many = {
      ...empty(),
      shots: Array.from({length: 30}, (_, i) => shot('attack', 'near', i % 3 !== 0)),
    };
    const rate = (data: ScoutingData) =>
      findInsights(data, {attack: true, defense: false}, null, table).find(
        (i) => i.key === 'attack-goal-rate',
      )!;
    expect(rate(few).certainty).toBe('wahrscheinlich');
    expect(rate(few).n).toBe(5);
    expect(rate(many).certainty).toBe('deutlich');
  });

  it('finds a striker who always shoots after the same waiting time', () => {
    const data = {
      ...empty(),
      shots: [2, 2.1, 1.9, 2, 2.05, 1.95].map((hold) => ({
        ...shot('attack', 'far', false),
        hold,
      })),
    };
    const found = findInsights(data, {attack: true, defense: false}, null, table);
    expect(found.find((i) => i.key === 'attack-rhythm')?.text).toContain('nach etwa 2,0 s');
  });

  it('points to the scenes behind a finding', () => {
    const data = {
      ...empty(),
      shots: [
        {...shot('attack', 'near', false), time: 4},
        {...shot('attack', 'near', true), time: 9},
        shot('attack', 'near', false),
      ],
    };
    // The missed shots with a time, for a weak goal rate.
    expect(insightEvidence('attack-goal-rate', 'weakness', data, null).map((e) => e.time)).toEqual([
                                                                                                     4,
                                                                                                   ]);
    const opponent = {...empty(), shots: [{...shot('attack', 'far', true), time: 7}]};
    const conceded = insightEvidence('defense-conceded', 'weakness', empty(), opponent);
    expect(conceded).toEqual([expect.objectContaining({time: 7, opponent: true})]);
  });
});
