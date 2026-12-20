import {describe, expect, it} from 'vitest';
import {TABLE} from './active-table';
import type {FrameResult} from './frame-analyzer';
import {mergeScoutingData, Scouting, slicePositions} from './scouting';
import type {RodRole, Team} from './table';

function contact(time: number, role: RodRole = 'midfield', team: Team = 'home'): FrameResult {
  const rod = TABLE.rods.find((r) => r.team === team && r.role === role)!;
  const ball = {x: rod.x, y: rod.figures[0]!};
  return {
    time,
    ball,
    tracked: ball,
    speed: 0,
    rods: [],
    lanes: {rod, lanes: []},
    positions: null,
    straightOpen: false,
    measured: null,
    event: null,
    goal: null,
  };
}

function hold(scout: Scouting, start: number, role: RodRole = 'midfield', team: Team = 'home') {
  for (const step of [0, 0.08, 0.16]) scout.add(contact(start + step, role, team));
}

describe('measured control during an attack', () => {
  it('ignores a glance, a fast crossing and a reconstructed or pinned ball', () => {
    const scout = new Scouting(TABLE, 'home');
    for (const flag of [
      {reconstructed: true},
      {estimatedPin: true},
      {coveredBall: true},
      {speed: 1350},
    ]) {
      scout.reset();
      for (const time of [0, 0.08, 0.16, 0.24]) scout.add({...contact(time), ...flag});
      expect(scout.snapshot().possessions).toEqual([]);
    }
    scout.reset();
    scout.add(contact(0));
    scout.add(contact(0.135));
    hold(scout, 0.16, 'midfield', 'away');
    expect(scout.snapshot().possessions).toEqual([]);
  });

  it('permits a short occlusion and freezes the previous snapshot', () => {
    const scout = new Scouting(TABLE, 'home');
    hold(scout, 0);
    const before = scout.snapshot();
    scout.add({...contact(0.2), ball: null});
    scout.add(contact(0.3));
    expect(before.possessions).toEqual([{from: 0, until: 0.16, role: 'midfield'}]);
    expect(scout.snapshot().possessions).toEqual([{from: 0, until: 0.3, role: 'midfield'}]);
    expect(scout.snapshot().breaks).toEqual([]);
    scout.reset();
    expect(scout.snapshot()).toMatchObject({possessions: [], breaks: []});
  });

  it('can flag a visible holding rod for review without counting it as measured control', () => {
    const scout = new Scouting(TABLE, 'home');
    hold(scout, 0, 'attack');
    const pin = (time: number): FrameResult => {
      const sample = contact(time, 'attack');
      const rod = sample.lanes!.rod;
      return {
        ...sample,
        ball: null,
        estimatedPin: true,
        holding: {rod: rod.index, tilt: 0.6},
        rods: [{rod, figures: [...rod.figures], seen: [true, true, true]}],
      };
    };
    for (const t of [0.25, 0.38, 0.52, 0.65, 0.8]) scout.add(pin(t));
    const visible = scout.snapshot();
    expect(visible.possessions).toEqual([{role: 'attack', from: 0, until: 0.16, pinUntil: 0.8}]);
    expect(visible.breaks).toEqual([0.8]);
    expect(visible.cuts).toEqual([]);
    scout.add({...pin(0.85), outsideView: true});
    scout.add(pin(0.9));
    expect(scout.snapshot().cuts).toEqual([0.85]);
    expect(scout.snapshot().possessions).toEqual(visible.possessions);
  });

  it('interrupts both teams on a cut, missing imagery, unseen ball or goal exactly once', () => {
    for (const side of ['home', 'away'] as const) {
      const scout = new Scouting(TABLE, side);
      hold(scout, 0);
      for (const time of [0.2, 0.24]) scout.add({...contact(time), outsideView: true, ball: null});
      hold(scout, 0.3);
      hold(scout, 1);
      for (const time of [1.4, 1.6, 1.8, 2]) scout.add({...contact(time), ball: null});
      hold(scout, 2.1);
      scout.add({...contact(2.3), goal: 'home', ball: null});
      expect(scout.snapshot().breaks).toEqual([0.2, 1, 1.8, 2.3]);
      expect(scout.snapshot().possessions).toHaveLength(side === 'home' ? 4 : 0);
    }
  });

  it('keeps snapshots by position and handles games that predate the timeline', () => {
    const scout = new Scouting(TABLE, 'home');
    hold(scout, 0, 'defense');
    hold(scout, 0.24);
    const data = scout.snapshot();
    const attack = slicePositions(data, {attack: true, defense: false});
    const defense = slicePositions(data, {attack: false, defense: true});
    expect(attack.possessions?.map((p) => p.role)).toEqual(['midfield']);
    expect(defense.possessions?.map((p) => p.role)).toEqual(['defense']);
    expect(mergeScoutingData([defense, attack])?.possessions).toEqual(data.possessions);
    const old = {...data, possessions: undefined, breaks: undefined};
    expect(mergeScoutingData([old, data])?.possessions).toBeUndefined();
  });
});
