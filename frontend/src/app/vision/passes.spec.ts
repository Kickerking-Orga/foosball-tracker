import {describe, expect, it} from 'vitest';
import {editGameData} from '../games/game-review';
import {passLabel, teamScenes} from '../games/scenes';
import {TABLE} from './active-table';
import type {FrameResult} from './frame-analyzer';
import {confirmedPass, Scouting, scoutingReport, slicePositions} from './scouting';
import {nearestRod, type Team} from './table';

function frame(time: number, x: number, y = 260, speed = 0): FrameResult {
  return {
    time,
    ball: {x, y},
    tracked: {x, y},
    rods: [],
    speed,
    lanes: {rod: nearestRod(TABLE, x)!, lanes: []},
    measured: null,
    positions: null,
    straightOpen: false,
    event: null,
    goal: null,
  };
}

function covered(time: number, x: number, y = 260): FrameResult {
  return {...frame(time, x, y), ball: null, coveredBall: true, lanes: null};
}

function review(team: Team, frames: FrameResult[]) {
  const scout = new Scouting(TABLE, team);
  for (const observation of frames) scout.add(observation);
  return scout.snapshot();
}

const x = (index: number) => TABLE.rods[index]!.x;

describe('forward passes', () => {
  it('can confirm a deflection from a continuous rim but not a stationary or reconstructed patch', () => {
    const launch = [
      frame(0, 475, 185),
      frame(0.1, 481, 123),
      frame(0.133, 515, 135, 940),
      frame(0.16, 541, 151, 980),
    ];
    const nearOpponent = [covered(0.2, 588, 170), covered(0.22, 601, 157), covered(0.24, 605, 133)];
    const returnBall = [0.26, 0.28, 0.3, 0.32].map((t, i) => covered(t, 543, 94 - 12 * i));
    const end = [...nearOpponent, ...returnBall];
    expect(review('home', [...launch, ...end]).passes).toMatchObject([
      {time: 0.1, success: false, outcome: 'blocked'},
    ]);
    expect(
      review('home', [...launch, ...end.map((f) => ({...f, reconstructed: true}))]).passes,
    ).toEqual([]);
    expect(
      review('home', [
        ...launch,
        ...nearOpponent,
        ...returnBall.map((f) => covered(f.time, 603, 120)),
      ]).passes,
    ).toEqual([]);
    expect(
      review('home', [
        ...launch,
        ...nearOpponent,
        ...returnBall.map((f) => ({...f, time: f.time + 0.25})),
      ]).passes,
    ).toEqual([]);
  });

  it('dates the launch after a fast lateral pull and confirms the flight after a brief occlusion', () => {
    const data = review('away', [
      frame(0, 626, 310),
      frame(0.1, 625, 297),
      frame(0.15, 629, 245, 1050),
      frame(0.2, 631, 209, 750),
      covered(0.26, 634, 170),
      frame(0.333, 502, 134),
      frame(0.35, 482, 127, 642),
      frame(0.38, 446, 111, 1180),
      frame(0.47, 351, 71, 1100),
      frame(0.52, 326, 50),
      frame(0.62, 326, 55),
      frame(0.69, 326, 55),
    ]);
    expect(data.passes).toMatchObject([{time: 0.2, success: true, line: 'angled'}]);
    expect(confirmedPass(data.passes[0]!)).toBe(true);
  });

  it('recognises a diagonal kick deflected behind the opposing five without inventing possession', () => {
    // Measured positions relative to release in the first exchange of the sample video.
    const data = review('home', [
      frame(0.8, 472, 169, 427),
      frame(0.9, 476, 137, 354),
      frame(1, 483, 118, 270),
      frame(1.033, 517, 135, 979),
      frame(1.067, 543, 151, 921),
      covered(1.117, 602, 176),
      covered(1.167, 584, 122),
      frame(1.35, 549, 53),
      frame(1.42, 549, 79, 337),
      frame(1.5, 549, 104, 327),
      frame(1.55, 548, 120, 333),
    ]);
    expect(data.passes).toMatchObject([
      {
        fromRod: 'midfield',
        targetRod: 'attack',
        time: 1,
        line: 'angled',
        success: false,
        outcome: 'blocked',
      },
    ]);
    expect(data.passes[0]!.receivedBy).toBeUndefined();
    expect(passLabel(data.passes[0]!)).toContain('an der gegnerischen 5er geblockt');
    expect(scoutingReport(data, TABLE).passOptions).toMatchObject([{count: 1, successes: 0}]);
  });

  it('treats a reconstructed shaft position like an empty frame when checking a block', () => {
    const approach = [
      frame(0.8, 472),
      frame(0.9, 476),
      frame(1, 483),
      frame(1.033, 517, 260, 979),
      frame(1.067, 543, 260, 921),
    ];
    // No change of direction in the measured points. Only the rim would indicate a block.
    const returnBall = [1.25, 1.33, 1.4, 1.46].map((time) => frame(time, 549));
    const rim = [covered(1.117, 602), covered(1.167, 584)];
    const after = (middle: FrameResult[]) =>
      review('home', [...approach, ...middle, ...returnBall]).passes;
    const empty = after(rim.map((p) => ({...p, tracked: null, coveredBall: false})));
    expect(after(rim)).not.toEqual(empty);
    expect(after(rim.map((p) => ({...p, reconstructed: true})))).toEqual(empty);
  });

  it('requires actual ball pixels after occlusion and excludes restarts, seeks and shots', () => {
    const start = [
      frame(0, x(3)),
      frame(0.1, x(3)),
      frame(0.14, 518, 260, 900),
      frame(0.17, 549, 260, 900),
    ];
    const estimates = [covered(0.24, 605), covered(0.4, 540), covered(0.5, 542), covered(0.6, 541)];
    const atThree = [frame(0.4, x(5)), frame(0.5, x(5)), frame(0.6, x(5))];
    for (const end of [
      estimates,
      [{...covered(0.2, 570), goal: 'home' as const}, ...atThree],
      atThree.map((r) => ({...r, time: r.time + 4})),
      [
        {
          ...frame(0.21, 605),
          event: {
            kind: 'shot' as const,
            time: 0.1,
            speedKmh: 12,
            bank: false,
            from: {x: x(3), y: 260},
            to: {x: x(7), y: 260},
            rod: TABLE.rods[3]!,
          },
        },
        ...atThree,
      ],
    ]) {
      expect(review('home', [...start, ...end]).passes).toHaveLength(0);
    }
  });

  it('distinguishes recovery on the original five from a clean catch on the three', () => {
    const start = [
      frame(2, x(4)),
      frame(2.1, x(4)),
      frame(2.16, 570, 210, 900),
      frame(2.22, 505, 185, 910),
    ];
    const back = review('away', [
      ...start,
      frame(2.42, x(4)),
      frame(2.52, x(4)),
      frame(2.62, x(4)),
    ]);
    expect(back.passes).toMatchObject([
      {outcome: 'recovered', success: false, receivedBy: 'midfield'},
    ]);
    const caught = review('away', [
      ...start,
      frame(2.27, 448, 110, 1106),
      frame(2.35, 353, 70, 1110),
      covered(2.48, 331, 42),
      frame(2.8, 327, 116),
      frame(2.88, 327, 135),
      frame(2.95, 326, 152),
    ]);
    expect(caught.passes).toMatchObject([
      {outcome: 'received', success: true, receivedBy: 'attack'},
    ]);
    expect(confirmedPass(caught.passes[0]!)).toBe(true);
  });

  it.each([
    [0, 1, 'Torwart → 2'],
    [0, 3, 'Torwart → 5'],
    [0, 5, 'Torwart → 3'],
    [1, 3, '2 → 5'],
    [1, 5, '2 → 3'],
    [3, 5, '5 → 3'],
  ] as const)('maps a forward pass from rod %i to %i', (from, to, label) => {
    const data = review('home', [
      frame(0, x(from)),
      frame(0.12, x(from)),
      frame(0.16, x(from) + 52, 260, 1300),
      frame(0.2, x(from) + 108, 260, 1400),
      frame(0.38, x(to)),
      frame(0.48, x(to)),
      frame(0.58, x(to)),
    ]);
    expect(data.passes).toMatchObject([
      {success: true, fromRod: TABLE.rods[from]!.role, targetRod: TABLE.rods[to]!.role},
    ]);
    expect(passLabel(data.passes[0]!)).toContain('Pass ' + label);
    expect(confirmedPass(data.passes[0]!)).toBe(true);
  });

  it('rejects backward changes of possession and motion along one row', () => {
    for (const [from, to] of [
      [5, 3],
      [3, 1],
      [1, 0],
      [3, 3],
    ] as const) {
      expect(
        review('home', [
          frame(0, x(from), 40),
          frame(0.1, x(from), 100),
          frame(0.25, x(to), 350),
          frame(0.35, x(to), 420),
          frame(0.45, x(to), 460),
        ]).passes,
      ).toHaveLength(0);
    }
  });

  it('lets a short hand-off settle at the two before judging the distance from the goalie', () => {
    const data = review('home', [
      frame(0.1, 68, 305),
      frame(0.2, 71, 288),
      covered(0.29, 110, 260),
      frame(0.33, 134, 247),
      frame(0.4, 163, 210),
      frame(0.5, 189, 186),
      frame(0.57, 191, 183),
      frame(0.64, 191, 180),
      frame(0.72, 191, 164),
    ]);
    expect(data.passes).toMatchObject([
      {fromRod: 'goalie', targetRod: 'defense', inferred: true, success: true},
    ]);
  });

  it('keeps the route and block on manual confirmation, removing the block on correction', () => {
    const home = review('home', [
      frame(1, x(3)),
      frame(1.1, x(3)),
      frame(1.17, 536, 260, 850),
      covered(1.24, 605),
      frame(1.45, 547),
      frame(1.53, 547),
      frame(1.61, 547),
    ]);
    expect(home.passes).toMatchObject([{inferred: true, outcome: 'blocked'}]);
    const edit = (success: boolean) =>
      editGameData(
        {teams: {home, away: review('away', [])}},
        {time: 1.1, team: 'home', kind: 'pass'},
        {action: 'success', success},
      ).teams.home.passes[0]!;
    expect(confirmedPass(edit(false))).toBe(true);
    expect(passLabel(edit(false))).toContain('geblockt');
    expect(passLabel(edit(true))).toContain('angekommen');
    expect(edit(true).outcome).toBeUndefined();
  });

  it('keeps defender passes separate from 5 → 3 rates, also after review and in legacy recordings', () => {
    const home = review('home', [
      frame(0, x(1)),
      frame(0.1, x(1)),
      frame(0.35, x(3)),
      frame(0.45, x(3)),
      frame(0.55, x(3)),
    ]);
    const pass = home.passes[0]!;
    expect(pass).toMatchObject({fromRod: 'defense', targetRod: 'midfield', inferred: true});
    home.passes.push({time: 3, from: 'near', line: 'bank', zone: 'far', success: false});
    const {teams} = editGameData(
      {teams: {home, away: review('away', [])}},
      {time: pass.time!, team: 'home', kind: 'pass'},
      {action: 'success', success: true},
    );
    expect(teams.home.passes[0]?.inferred).toBeUndefined();
    expect(scoutingReport(teams.home, TABLE)).toMatchObject({
      passAttempts: 2,
      passes: 1,
      passOptions: [{line: 'bank', count: 1, successes: 0}],
    });
    expect(slicePositions(teams.home, {attack: false, defense: true}).passes).toHaveLength(1);
    expect(slicePositions(teams.home, {attack: true, defense: false}).passes).toHaveLength(1);
    const lineup = {
      homeDefenseId: 'back',
      homeAttackId: 'front',
      awayDefenseId: null,
      awayAttackId: null,
    };
    const scenes = teamScenes('game', lineup, 'home', teams.home);
    expect(scenes.map((s) => s.playerId)).toEqual(['back', 'front']);
    expect(scenes[0]!.label).toContain('2 → 5');
    expect(scenes[1]!.label).toContain('5 → 3');
  });
});
