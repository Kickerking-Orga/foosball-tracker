import {describe, expect, it} from 'vitest';
import {BallDetector, mergeFragments} from './ball-detector';
import {BallTracker, type BallObservation} from './ball-tracker';
import {
  orderCorners,
  rodEndPoints,
  swapSides,
  tableCorners,
  withTableHandedness,
} from './calibration';
import {findRodEnds} from './rod-calibration';
import {FigureLocator, type RodObservation} from './figure-detector';
import {
  applyHomography,
  computeHomography,
  convexHull,
  interpolateHomography,
  invertMat3,
  type Point,
} from './geometry';
import {findFieldCorners} from './auto-calibration';
import type {FrameResult} from './frame-analyzer';
import {DEFAULT_LANE_OPTIONS, findLanes, laneAt, passTargets} from './lanes';
import {findBestPositions} from './positions';
import {
  mergeScoutingData,
  Scouting,
  scoutingReport,
  slicePositions,
  type ScoutingData,
} from './scouting';
import {shotStyle} from './shot-style';
import {TableMeasurement} from './table-measurement';
import {ShotDetector} from './shot-detector';
import {LEONHART_CONFIG, LEONHART_PRO_TOURNAMENT as table} from './leonhart';
import {TORNADO} from './tournament-tables';
import {centimetresToMillimetres, createProfile, type Rod} from './table';

const rod = (index: number): Rod => table.rods[index]!;

function observations(figuresByRod: Record<number, number[]>): RodObservation[] {
  return table.rods.map((r) => {
    const figures = figuresByRod[r.index] ?? [];
    return {rod: r, figures, seen: figures.map(() => true)};
  });
}

describe('homography', () => {
  it('maps the four calibration points exactly and inverts', () => {
    const src = [
      {x: 0, y: 0},
      {x: 1113, y: 0},
      {x: 1113, y: 680},
      {x: 0, y: 680},
    ];
    const dst = [
      {x: 40, y: 30},
      {x: 600, y: 45},
      {x: 590, y: 400},
      {x: 55, y: 380},
    ];
    const h = computeHomography(src, dst);
    src.forEach((p, i) => {
      const q = applyHomography(h, p);
      expect(q.x).toBeCloseTo(dst[i]!.x, 6);
      expect(q.y).toBeCloseTo(dst[i]!.y, 6);
    });
    const back = applyHomography(invertMat3(h), applyHomography(h, {x: 300, y: 200}));
    expect(back.x).toBeCloseTo(300, 6);
    expect(back.y).toBeCloseTo(200, 6);
  });
});

describe('perspective', () => {
  // Pinhole camera behind the home goal, 30 degrees above the table.
  const project = (x: number, y: number, z: number): Point => {
    const cam = {x: -570, y: 340, z: 650};
    const f = {x: Math.cos(Math.PI / 6), y: 0, z: -Math.sin(Math.PI / 6)};
    const r = {x: 0, y: -1, z: 0};
    const u = {x: Math.sin(Math.PI / 6), y: 0, z: Math.cos(Math.PI / 6)};
    const d = {x: x - cam.x, y: y - cam.y, z: z - cam.z};
    const dot = (a: typeof d, b: typeof d) => a.x * b.x + a.y * b.y + a.z * b.z;
    const depth = dot(d, f);
    return {x: 400 + (800 * dot(d, r)) / depth, y: 500 - (800 * dot(d, u)) / depth};
  };
  const corners = [
    {x: 0, y: 0},
    {x: 1113, y: 0},
    {x: 1113, y: 680},
    {x: 0, y: 680},
  ];
  const plane = (z: number) =>
    computeHomography(
      corners,
      corners.map((c) => project(c.x, c.y, z)),
    );

  it('interpolates the homography of the ball plane between field and rod plane', () => {
    const ballPlane = interpolateHomography(plane(0), plane(75), 17.6 / 75);
    for (const p of [
      {x: 100, y: 50},
      {x: 556, y: 340},
      {x: 1000, y: 600},
    ]) {
      const expected = project(p.x, p.y, 17.6);
      const actual = applyHomography(ballPlane, p);
      expect(actual.x).toBeCloseTo(expected.x, 6);
      expect(actual.y).toBeCloseTo(expected.y, 6);
    }
  });

  it('builds the convex hull of a point set', () => {
    const hull = convexHull([
                              {x: 0, y: 0},
                              {x: 2, y: 0},
                              {x: 1, y: 1},
                              {x: 2, y: 2},
                              {x: 0, y: 2},
                            ]);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual({x: 1, y: 1});
  });
});

describe('calibration', () => {
  it('orders corners counter-clockwise starting with a long edge, like a table from above', () => {
    // Table seen in portrait orientation: the long side runs vertically in the image.
    const taps = [
      {x: 0.8, y: 0.9},
      {x: 0.2, y: 0.1},
      {x: 0.2, y: 0.9},
      {x: 0.8, y: 0.1},
    ];
    const ordered = orderCorners(taps, 9 / 16);
    expect(ordered[0]).toEqual({x: 0.2, y: 0.1});
    expect(ordered[1]).toEqual({x: 0.2, y: 0.9});
    expect(swapSides(ordered)[0]).toEqual({x: 0.8, y: 0.9});
  });

  it('turns a calibration saved mirrored the right way round, keeping the home goal', () => {
    const clockwise = [
      {x: 0.8, y: 0.1},
      {x: 0.8, y: 0.9},
      {x: 0.2, y: 0.9},
      {x: 0.2, y: 0.1},
    ];
    const fixed = withTableHandedness({corners: clockwise}).corners;
    expect(fixed).toEqual([...clockwise].reverse());
    // Home goal edge corners[3] -> corners[0] is the same side of the image.
    expect(new Set([fixed[3], fixed[0]])).toEqual(new Set([clockwise[3], clockwise[0]]));
    expect(withTableHandedness({corners: fixed}).corners).toEqual(fixed);
  });
});

describe('figure locator', () => {
  // Straight top-down view at 0.5 px/mm: a figure shows as its 24 x 34 mm outline.
  const scale = 0.5;
  const width = Math.ceil(table.length * scale);
  const height = Math.ceil(table.width * scale);
  const field = {r: 58, g: 106, b: 88};
  const green = {r: 46, g: 160, b: 64};
  const black = {r: 28, g: 28, b: 30};
  const draw = (figures: Point[]) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      data.set([field.r, field.g, field.b, 255], i * 4);
    }
    for (const f of figures) {
      for (let y = Math.round((f.y - 17) * scale); y < (f.y + 17) * scale; y++) {
        for (let x = Math.round((f.x - 12) * scale); x < (f.x + 12) * scale; x++) {
          data.set([green.r, green.g, green.b, 255], (y * width + x) * 4);
        }
      }
    }
    return {data, width, height};
  };

  it('finds a shifted rod and places a hidden figure from the others', () => {
    const midfield = rod(3);
    const truth = midfield.figures.map((y) => y + 30);
    const locator = new FigureLocator(
      table,
      (p) => ({x: p.x * scale, y: p.y * scale}),
      width,
      height,
    );
    // The middle figure is hidden, e.g. by a hand.
    const frame = draw(truth.filter((_, k) => k !== 2).map((y) => ({x: midfield.x, y})));
    const result = locator.locate(frame, {home: green, away: black}, field)[3]!;
    result.figures.forEach((y, k) => expect(Math.abs(y - truth[k]!)).toBeLessThanOrEqual(3));
    expect(result.seen).toEqual([true, true, false, true, true]);
  });

  it('notices a rod turned up from the figures lying flat, and not a standing one', () => {
    const locator = new FigureLocator(
      table,
      (p) => ({x: p.x * scale, y: p.y * scale}),
      width,
      height,
    );
    const attack = rod(5);
    // Home figures turned up: foot 72 mm back towards the own goal, head 42 mm forward.
    const lying = attack.figures.flatMap((y) =>
                                           [-60, -45, -30, -15, 0, 15, 30].map((dx) => ({x: attack.x + dx, y})),
    );
    const raised = locator.locate(draw(lying), {home: green, away: black}, field)[5]!;
    expect(raised.raised).toBe(true);
    const standing = locator.locate(
      draw(attack.figures.map((y) => ({x: attack.x, y}))),
      {home: green, away: black},
      field,
    )[5]!;
    expect(standing.raised).toBe(false);
  });

  it('reports nothing for a rod without any team colour', () => {
    const locator = new FigureLocator(
      table,
      (p) => ({x: p.x * scale, y: p.y * scale}),
      width,
      height,
    );
    const result = locator.locate(draw([]), {home: green, away: black}, field);
    expect(result.every((r) => r.figures.length === 0)).toBe(true);
  });
});

describe('lanes', () => {
  it('passes from the goalie to every own rod further forward, from the 2-man rod to the 3-man rod', () => {
    expect(passTargets(table, rod(0)).map((r) => r.index)).toEqual([1, 3, 5]);
    expect(passTargets(table, rod(1)).map((r) => r.index)).toEqual([5]);
    expect(passTargets(table, rod(6)).map((r) => r.index)).toEqual([2]);
    expect(passTargets(table, rod(3)).map((r) => r.index)).toEqual([5]);
    expect(passTargets(table, rod(4)).map((r) => r.index)).toEqual([2]);
    expect(passTargets(table, rod(5))).toEqual([]);
  });

  it('lets own figures block a shot', () => {
    // Ball on the home midfield; the home attack stands right in front of the goal centre.
    const ball = {x: rod(3).x + 20, y: 340};
    const open = findLanes(ball, observations({6: [40, 640], 7: [40]}), table, {
      reach: 60,
      shots: true,
      bankShots: false,
      passes: false,
      bestPositions: false,
      step: 3,
    })!;
    const blocked = findLanes(
      ball,
      observations({5: [157, 340, 523], 6: [40, 640], 7: [40]}),
      table,
      {
        reach: 60,
        shots: true,
        bankShots: false,
        passes: false,
        bestPositions: false,
        step: 3,
      },
    )!;
    const width = (a: typeof open) => a.lanes.reduce((sum, l) => sum + l.width, 0);
    expect(width(blocked)).toBeLessThan(width(open));
  });

  it('offers bank shots only from the goalie and the 2-man rod', () => {
    const lanesFrom = (index: number) =>
      findLanes({x: rod(index).x + 20, y: 340}, observations({}), table)!.lanes;
    expect(lanesFrom(1).some((l) => l.kind === 'bank')).toBe(true);
    expect(lanesFrom(3).some((l) => l.kind === 'bank')).toBe(false);
    expect(lanesFrom(5).some((l) => l.kind === 'bank')).toBe(false);
  });

  it('shows the whole goal open when no opponent figure is in the way', () => {
    const ball = {x: rod(5).x + 20, y: 340};
    const result = findLanes(ball, observations({6: [40, 640], 7: [40]}), table, {
      reach: 60,
      shots: true,
      bankShots: false,
      passes: false,
      bestPositions: false,
      step: 3,
    });
    expect(result?.rod.index).toBe(5);
    expect(result?.lanes).toHaveLength(1);
    expect(result!.lanes[0]!.width).toBeGreaterThan(190);
  });

  it('splits the goal around a goalie standing in the centre', () => {
    const ball = {x: rod(5).x + 20, y: 340};
    const result = findLanes(ball, observations({6: [40, 640], 7: [340]}), table, {
      reach: 60,
      shots: true,
      bankShots: false,
      passes: false,
      bestPositions: false,
      step: 3,
    });
    const shots = result!.lanes.filter((l) => l.kind === 'shot');
    expect(shots).toHaveLength(2);
    expect(shots.every((l) => l.width < 100)).toBe(true);
  });

  it('counts shots grazing the inside of a post as goals', () => {
    const ball = {x: rod(5).x + 20, y: 340};
    const result = findLanes(ball, observations({6: [40, 640], 7: [40]}), table, {
      reach: 60,
      shots: true,
      bankShots: false,
      passes: false,
      bestPositions: false,
      step: 1,
    });
    const lane = result!.lanes[0]!;
    const nearPost = lane.edges[0][lane.edges[0].length - 1]!.y;
    const post = (table.width - table.goalWidth) / 2;
    // The ball centre may pass closer to the post than one ball radius.
    expect(nearPost).toBeLessThan(post + table.ballDiameter / 2);
    expect(nearPost).toBeGreaterThan(post);
  });

  it('keeps the single goalie in front of the goal', () => {
    const goalie = rod(0);
    expect(goalie.figures).toHaveLength(1);
    expect(goalie.travel + table.figure.chestWidth / 2).toBeLessThan(table.goalWidth / 2);
  });

  it('plays a dead ball between two rods with the nearer rod', () => {
    // 70 mm in front of the home 5-man rod: out of every figure's reach.
    const ball = {x: rod(3).x + 70, y: 340};
    expect(findLanes(ball, observations({}), table)?.rod.index).toBe(3);
  });

  it('leaves out direct shots when they are switched off', () => {
    const ball = {x: rod(5).x + 20, y: 340};
    const result = findLanes(ball, observations({}), table, {
      ...DEFAULT_LANE_OPTIONS,
      shots: false,
    })!;
    expect(result.lanes.some((l) => l.kind === 'shot')).toBe(false);
  });
});

describe('shot detector', () => {
  it('detects a shot towards the away goal', () => {
    const detector = new ShotDetector(table);
    const start = {x: rod(5).x + 20, y: 340};
    expect(detector.push(start, 0)).toBeNull();
    expect(detector.push(start, 1 / 60)).toBeNull();
    // 10 m/s = 36 km/h straight at the goal
    expect(detector.push({x: start.x + 10000 / 60, y: 340}, 2 / 60)).toBeNull();
    expect(detector.push(null, 2 / 60 + 0.2)).toMatchObject({kind: 'shot', rod: {index: 5}});
  });

  it('measures from the first moving frame, so the kick between two frames does not slow it', () => {
    const detector = new ShotDetector(table);
    detector.push({x: 800, y: 340}, 0);
    // Kicked half a frame before the next one at 10 m/s.
    const step = 10000 / 60;
    [0.5, 1.5, 2.5, 3.5].forEach((n, i) =>
                                   detector.push({x: 800 + step * n, y: 340}, (i + 1) / 60),
    );
    const event = detector.push(null, 0.4);
    expect(event?.speedKmh).toBeCloseTo(36, 0);
  });

  it('does not count a rebound off the goalie as a shot', () => {
    const detector = new ShotDetector(table);
    const goalie = rod(7).x;
    detector.push({x: goalie - 300, y: 340}, 0);
    detector.push({x: goalie - 150, y: 340}, 1 / 60);
    const shot = detector.push({x: goalie - 30, y: 340}, 2 / 60);
    expect(shot).toBeNull();
    // Bounces back towards the home goal.
    const first = detector.push({x: goalie - 110, y: 340}, 3 / 60);
    expect(first?.kind).toBe('shot');
    detector.push({x: goalie - 190, y: 340}, 4 / 60);
    const rebound = detector.push(null, 4 / 60 + 0.2);
    expect(rebound?.kind).toBe('move');
  });

  it('does not count a deflected ball that speeds up again as a new shot', () => {
    const detector = new ShotDetector(table);
    const x = rod(1).x + 40;
    detector.push({x, y: 340}, 0);
    detector.push({x: x + 10000 / 60, y: 340}, 1 / 60);
    detector.push({x: x + 20000 / 60, y: 340}, 2 / 60);
    // Grazes a figure: one slow frame, then it rolls on at 4 m/s.
    const touch = x + 20000 / 60 + 1500 / 60;
    expect(detector.push({x: touch, y: 345}, 3 / 60)?.kind).toBe('shot');
    detector.push({x: touch + 4000 / 60, y: 350}, 4 / 60);
    detector.push({x: touch + 8000 / 60, y: 355}, 5 / 60);
    expect(detector.push(null, 0.4)?.kind).toBe('move');
  });

  it('still counts a shot out of a slow pull', () => {
    const detector = new ShotDetector(table);
    const x = rod(5).x + 30;
    // Pulled sideways at 1.5 m/s, then shot at 8 m/s.
    [0, 1, 2, 3].forEach((i) => detector.push({x, y: 400 - (1500 / 60) * i}, i / 60));
    const y = 400 - (1500 / 60) * 3;
    detector.push({x: x + 8000 / 60, y}, 4 / 60);
    detector.push({x: x + 16000 / 60, y}, 5 / 60);
    expect(detector.push(null, 0.4)?.kind).toBe('shot');
  });

  it('keeps a bank shot as one shot and follows it off the wall into the goal', () => {
    const detector = new ShotDetector(table);
    // Home 2-man rod plays at the low wall; the ball turns 30 mm from it and runs on forward.
    const x = rod(1).x + 40;
    const path = [
      {x, y: 200},
      {x: x + 100, y: 140},
      {x: x + 200, y: 80},
      {x: x + 300, y: 52},
      {x: x + 400, y: 100},
      {x: x + 500, y: 160},
    ];
    path.forEach((p, i) => expect(detector.push(p, i / 60)).toBeNull());
    const event = detector.push(null, 0.4)!;
    expect(event.bank).toBe(true);
    expect(event.kind).toBe('shot');
    expect(event.rod?.index).toBe(1);
  });

  it('counts a move that reaches the goal line wide of the goal as a shot, not a pass', () => {
    const detector = new ShotDetector(table);
    const x = rod(3).x + 40;
    detector.push({x, y: 120}, 0);
    detector.push({x: x + 200, y: 118}, 1 / 60);
    detector.push({x: table.length - 60, y: 110}, 0.1);
    expect(detector.push(null, 0.4)?.kind).toBe('shot');
  });

  it('judges a shot by its line up to the figure that deflects it', () => {
    const detector = new ShotDetector(table);
    // Away defence shoots at the goal; a midfield figure sends the ball sideways.
    const path = [
      {x: rod(6).x - 30, y: 300},
      {x: rod(6).x - 180, y: 310},
      {x: rod(6).x - 330, y: 320},
      {x: rod(6).x - 370, y: 460},
    ];
    const events = path.map((p, i) => detector.push(p, i / 60)).filter((e) => e !== null);
    expect(events.map((e) => [e.kind, e.rod?.index])).toEqual([['shot', 6]]);
    // Nobody played the deflected ball.
    expect(detector.push(null, 0.4)?.kind).toBe('move');
  });

  it('measures the speed the ball was played with, not the slow end of the move', () => {
    const detector = new ShotDetector(table);
    detector.push({x: 300, y: 340}, 0);
    // 10 m/s for the first 8 frames (longer than the release window), then only 3 m/s.
    for (let i = 1; i <= 8; i++) {
      detector.push({x: 300 + (10000 / 60) * i, y: 340}, i / 60);
    }
    const end = 300 + (10000 / 60) * 8;
    for (let i = 1; i <= 18; i++) {
      detector.push({x: end + (3000 / 60) * i, y: 340}, (8 + i) / 60);
    }
    const event = detector.push(null, 1);
    expect(event?.speedKmh).toBeCloseTo(36, 0);
  });

  it('reports the speed in km/h', () => {
    const detector = new ShotDetector(table);
    detector.push({x: 800, y: 340}, 0);
    detector.push({x: 800 + 10000 / 60, y: 340}, 1 / 60);
    const event = detector.push({x: 800 + 10000 / 60, y: 340}, 2 / 60);
    expect(event?.speedKmh).toBeCloseTo(36, 5);
  });
});

describe('ball tracker', () => {
  const spot = (x: number, y: number): BallObservation => ({x, y, sizeCost: 0.05, strong: true});
  /** A ball resting at 300/340, then one frame per entry; null while it is hidden. */
  const follow = (path: ({x: number; y: number} | null)[]) => {
    const tracker = new BallTracker();
    const observe = (p: {x: number; y: number} | null, i: number) =>
      tracker.observe(p ? [spot(p.x, p.y)] : [], i / 60, 1 / 60, table);
    for (let i = 0; i < 6; i++) observe({x: 300, y: 340}, i);
    return path.map((p, i) => observe(p, 6 + i));
  };

  it('finds a shot that was hidden under a shaft right after the kick', () => {
    const results = follow([null, {x: 560, y: 350}, {x: 700, y: 355}]);
    // The first sighting far ahead proves nothing yet.
    expect(results[1]!.measurement).toBeNull();
    expect(results[2]!.measurement).toEqual({x: 700, y: 355});
    expect(results[2]!.launch).toEqual({p: {x: 560, y: 350}, t: 7 / 60});
    expect(results[2]!.restarted).toBe(false);
  });

  it('does not take two flashes off the line or at an impossible pace for a shot', () => {
    expect(follow([null, {x: 560, y: 350}, {x: 600, y: 560}])[2]!.measurement).toBeNull();
    expect(follow([null, {x: 860, y: 350}, {x: 910, y: 352}])[2]!.measurement).toBeNull();
  });

  it('starts on a ball that is already fast after three clear sightings on one line', () => {
    const start = (path: {x: number; y: number}[]) => {
      const tracker = new BallTracker();
      return path.map((p, i) => tracker.observe([spot(p.x, p.y)], i / 60, 1 / 60, table));
    };
    const shot = start([{x: 300, y: 340}, {x: 380, y: 350}, {x: 460, y: 360}]);
    expect(shot[1]!.measurement).toBeNull();
    expect(shot[2]!.measurement).toEqual({x: 460, y: 360});
    expect(shot[2]!.state!.velocity.x).toBeCloseTo(4800);
    const flashes = start([{x: 300, y: 340}, {x: 380, y: 350}, {x: 460, y: 460}]);
    expect(flashes[2]!.measurement).toBeNull();
  });

  it('follows a fast ball off the side wall while it is hidden', () => {
    const path = [
      {x: 420, y: 440},
      {x: 540, y: 540},
      {x: 660, y: 640},
      null,
      // The way turns one ball radius from the wall, straight on it would be at 840.
      {x: 900, y: 2 * (table.width - table.ballDiameter / 2) - 840},
    ];
    expect(follow(path).at(-1)!.measurement).toEqual(path.at(-1));
  });
});

describe('ball detector', () => {
  it('still finds a ball lying under a rod', () => {
    const width = 80;
    const height = 60;
    // The rod mask removes a 4 px strip through the ball centre.
    const mask = new Uint8Array(width * height).fill(1);
    for (let y = 0; y < height; y++) {
      for (let x = 38; x < 42; x++) {
        mask[y * width + x] = 0;
      }
    }
    const frame = (ball: boolean) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const x = i % width;
        const y = Math.floor(i / width);
        const onBall = ball && Math.hypot(x + 0.5 - 40, y + 0.5 - 30) <= 6;
        data.set(onBall ? [245, 245, 240, 255] : [58, 106, 88, 255], i * 4);
      }
      return {data, width, height};
    };
    const detector = new BallDetector(width, height, mask);
    for (let i = 0; i < 4; i++) {
      detector.detect(frame(false), () => 6, null, 30);
    }
    for (let i = 0; i < 30; i++) {
      detector.detect(frame(true), () => 6, null, 30);
    }
    const ball = detector.detect(frame(true), () => 6, null, 30);
    expect(ball?.x).toBeCloseTo(40, 0);
    expect(ball?.y).toBeCloseTo(30, 0);
  });

  it('absorbs a line that appears after the background was learned, but keeps a resting ball', () => {
    const width = 120;
    const height = 60;
    const frame = (line: boolean, ball: boolean) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const x = i % width;
        const y = Math.floor(i / width);
        const onLine = line && x >= 20 && x < 100 && (y === 40 || y === 41);
        const onBall = ball && Math.hypot(x + 0.5 - 60, y + 0.5 - 15) <= 5;
        data.set(onLine || onBall ? [245, 245, 240, 255] : [58, 106, 88, 255], i * 4);
      }
      return {data, width, height};
    };
    const detector = new BallDetector(width, height, new Uint8Array(width * height).fill(1));
    for (let i = 0; i < 4; i++) {
      detector.detect(frame(false, false), () => 5, null, 50);
    }
    // E.g. the camera was bumped: a line shows up where the background had none.
    for (let i = 0; i < 80; i++) {
      detector.detect(frame(true, true), () => 5, null, 50);
    }
    const ball = detector.detect(frame(true, true), () => 5, null, 50);
    expect(ball?.x).toBeCloseTo(60, 0);
    expect(ball?.y).toBeCloseTo(15, 0);
    expect(detector.detect(frame(true, false), () => 5, null, 50)).toBeNull();
  });

  it('finds a ball that already lies on the table when the analysis starts, but not a printed dot', () => {
    const width = 120;
    const height = 60;
    const disc = (x: number, y: number, cx: number, cy: number, r: number) =>
      Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      const y = Math.floor(i / width);
      const white = disc(x, y, 30, 30, 5) || disc(x, y, 90, 30, 5);
      data.set(white ? [245, 245, 240, 255] : [58, 106, 88, 255], i * 4);
    }
    const frame = {data, width, height};
    // The disc at x = 90 is a printed dot.
    const lines = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      if (disc(i % width, Math.floor(i / width), 90, 30, 8)) {
        lines[i] = 1;
      }
    }
    const detector = new BallDetector(
      width,
      height,
      new Uint8Array(width * height).fill(1),
      undefined,
      lines,
    );
    for (let i = 0; i < 4; i++) {
      detector.detect(frame, () => 5, null, 50);
    }
    const ball = detector.detect(frame, () => 5, null, 50);
    expect(ball?.x).toBeCloseTo(30, 0);
    expect(ball?.y).toBeCloseTo(30, 0);
  });

  it('joins the two halves of a ball split by a field line', () => {
    // Ball of radius 5 centred at (50, 50), a 2px line through x = 49..50 removes the middle.
    const left = {x: 46.5, y: 50, area: 30};
    const right = {x: 53.8, y: 50, area: 36};
    const far = {x: 120, y: 50, area: 70};
    const result = mergeFragments([left, right, far], () => 5);
    expect(result).toHaveLength(2);
    const ball = result.find((b) => b.x < 100)!;
    expect(ball.area).toBe(66);
    expect(ball.x).toBeCloseTo(50.5, 0);
  });

  it('finds a white blob on a green field after learning the background', () => {
    const width = 80;
    const height = 50;
    const frame = (ball: { x: number; y: number } | null) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const x = i % width;
        const y = Math.floor(i / width);
        const isBall = ball && Math.hypot(x + 0.5 - ball.x, y + 0.5 - ball.y) <= 3;
        data.set(isBall ? [245, 245, 240, 255] : [30, 110, 60, 255], i * 4);
      }
      return {data, width, height};
    };
    const detector = new BallDetector(width, height, new Uint8Array(width * height).fill(1));
    // Warm-up frames, then the background is learned from the empty field.
    for (let i = 0; i < 4; i++) {
      expect(detector.detect(frame(null), () => 3, null, 20)).toBeNull();
    }
    const blob = detector.detect(frame({x: 40, y: 20}), () => 3, null, 20);
    expect(blob?.x).toBeCloseTo(40, 0);
    expect(blob?.y).toBeCloseTo(20, 0);
  });
});

describe('best positions', () => {
  const options = {...DEFAULT_LANE_OPTIONS, bankShots: false};

  it('lets every figure of the rod take the ball, over the whole width of the table', () => {
    // Upper figure of the home 2-man rod at rest; the lower figure takes the ball over to the
    // wall, where it still touches its foot at the end of the stroke.
    const ball = {x: rod(1).x + 25, y: 456};
    const result = findBestPositions(ball, observations({1: [224, 456]}), table, options)!;
    expect(result.rod.index).toBe(1);
    expect(result.range[0]).toBeCloseTo(table.ballDiameter / 2, 5);
    expect(result.range[1]).toBeCloseTo(456 + rod(1).travel, 5);
  });

  it('keeps the ball where it is when every position is equally good', () => {
    const ball = {x: rod(5).x + 25, y: 340};
    const result = findBestPositions(ball, observations({5: [157, 340, 523]}), table, {
      ...options,
      passes: false,
    })!;
    const shot = result.best.find((b) => b.kind === 'shot')!;
    expect(Math.abs(shot.from.y - ball.y)).toBeLessThanOrEqual(5);
  });

  it('moves the ball past a defender into a straight gap, even if an angled one is wider', () => {
    // Home 3-man rod in the centre, away 2-man rod figure directly in front, no goalie.
    const ball = {x: rod(5).x + 25, y: 340};
    const figures = observations({5: [157, 340, 523], 6: [340, 572]});
    const lanesOptions = {...options, passes: false};
    const widest = (y: number) =>
      Math.max(
        ...findLanes({...ball, y}, figures, table, lanesOptions)!.lanes.map((l) => l.width),
      );
    const shot = findBestPositions(ball, figures, table, lanesOptions)!.best.find(
      (b) => b.kind === 'shot',
    )!;
    expect(shot.straight).toBe(true);
    expect(Math.abs(shot.from.y - ball.y)).toBeGreaterThan(50);
    // Between the post and the defender's foot: 311.4 - 247.2 mm of centre positions plus the ball.
    expect(shot.width).toBeCloseTo(99.4, 0);
    expect(shot.width).toBeGreaterThan(widest(340));
    // From the side the whole goal would be open at an angle.
    expect(widest(460)).toBeGreaterThan(shot.width);
  });

  it('offers further positions through other gaps, straight ones before angled ones', () => {
    // The defender in the middle leaves a straight gap on each side of him.
    const ball = {x: rod(5).x + 25, y: 340};
    const figures = observations({5: [157, 340, 523], 6: [340, 572]});
    const result = findBestPositions(ball, figures, table, {
      ...options,
      passes: false,
      bestPositionCount: 3,
    })!;
    const shots = result.best.filter((b) => b.kind === 'shot');
    expect(shots.map((s) => s.rank)).toEqual(shots.map((_, i) => i));
    expect(shots[0]!.straight && shots[1]!.straight).toBe(true);
    expect(Math.sign(shots[0]!.from.y - 340)).toBe(-Math.sign(shots[1]!.from.y - 340));
    expect(shots[0]!.width).toBeGreaterThanOrEqual(shots[1]!.width);
    const firstAngled = shots.findIndex((s) => !s.straight);
    if (firstAngled >= 0) {
      expect(shots.slice(firstAngled).every((s) => !s.straight)).toBe(true);
    }
  });

  it('keeps one position per kind by default', () => {
    const ball = {x: rod(5).x + 25, y: 340};
    const figures = observations({5: [157, 340, 523], 6: [340, 572]});
    const result = findBestPositions(ball, figures, table, {...options, passes: false})!;
    expect(result.best.filter((b) => b.kind === 'shot')).toHaveLength(1);
  });

  it('offers an angled shot when no straight gap is in reach', () => {
    // Opponents cover the whole goal mouth straight ahead; at an angle the near post stays open.
    const ball = {x: rod(3).x + 25, y: 98};
    const figures = observations({
                                   3: [98, 219, 340, 461, 582],
                                   4: [415],
                                   6: [250, 360],
                                   7: [305],
                                 });
    const result = findBestPositions(ball, figures, table, {...options, passes: false})!;
    const shot = result.best.find((b) => b.kind === 'shot')!;
    expect(shot.straight).toBe(false);
  });

  it('passes from the 2-man rod only to the 3-man rod', () => {
    const ball = {x: rod(1).x + 25, y: 456};
    const result = findBestPositions(ball, observations({1: [224, 456]}), table, options)!;
    const pass = result.best.find((b) => b.kind === 'pass')!;
    expect(pass.lane.targetRod?.role).toBe('attack');
  });
});

describe('table config', () => {
  it('reads the table config in centimetres', () => {
    const inCm = {
      ...LEONHART_CONFIG,
      field: {length: 111.3, width: 68},
      ball: {diameter: 3.52},
      rods: LEONHART_CONFIG.rods.map((r) => ({
        ...r,
        x: r.x / 10,
        figures: r.figures.map((f) => f / 10),
      })),
    };
    const mm = centimetresToMillimetres(inCm);
    expect(mm.name).toBe(LEONHART_CONFIG.name);
    expect(mm.field).toEqual({length: 1113, width: 680});
    expect(mm.ball.diameter).toBe(35.2);
    expect(mm.rods[0]!.team).toBe('home');
    expect(mm.rods[0]!.figures).toEqual(LEONHART_CONFIG.rods[0]!.figures);
    mm.rods.forEach((r, i) => expect(r.x).toBeCloseTo(LEONHART_CONFIG.rods[i]!.x, 5));
  });

  it('turns figures measured at the handle stop into middle positions for both teams', () => {
    // Defence: 35 and 267 mm from the handle-side wall at the stop, 378 mm stroke.
    expect(rod(1).figures).toEqual([224, 456]);
    expect(rod(6).figures).toEqual([224, 456]);
    expect(rod(1).travel).toBe(189);
  });

  it('leaves out field lines with size 0', () => {
    const profile = createProfile({
                                    ...LEONHART_CONFIG,
                                    markings: {
                                      ...LEONHART_CONFIG.markings,
                                      centerCircleRadius: 0,
                                      penaltyArc: {center: 185, radius: 0},
                                    },
                                  });
    expect(profile.markings.some((m) => m.kind === 'circle')).toBe(false);
    expect(profile.markings.some((m) => m.kind === 'arc')).toBe(false);
    expect(table.markings.filter((m) => m.kind === 'arc')).toHaveLength(2);
  });
});

describe('shot style', () => {
  const x = rod(5).x + 30;
  const history = (from: number, to: number) =>
    Array.from({length: 9}, (_, k) => ({
      p: {x, y: from + ((to - from) * k) / 8},
      t: 0.2 + k * 0.05,
    }));
  const shot = (y: number, toY = y) => ({
    time: 0.6,
    speedKmh: 30,
    rod: rod(5),
    kind: 'shot' as const,
    from: {x, y},
    to: {x: x + 150, y: toY},
    bank: false,
  });

  it('recognises a pinned pull shot fired straight', () => {
    // Home players stand at y = 0: pulling moves the ball to smaller y.
    expect(shotStyle(shot(320), history(400, 320))).toEqual({
                                                              setup: 'pull',
                                                              pinned: true,
                                                              line: 'straight',
                                                            });
  });

  it('recognises a push shot at an angle', () => {
    const style = shotStyle(shot(400, 460), history(320, 400))!;
    expect(style.setup).toBe('push');
    expect(style.line).toBe('angled');
  });
});

describe('lane of a shot', () => {
  it('finds the open lane a shot went through, and none for a shot wide of it', () => {
    const lanes = findLanes(
      {x: rod(5).x + 20, y: 340},
      observations({6: [40, 640], 7: [40]}),
      table,
    )!.lanes;
    expect(laneAt(lanes, 340)?.kind).toBe('shot');
    expect(laneAt(lanes, 100)).toBeNull();
  });
});

function frame(time: number, patch: Partial<FrameResult>): FrameResult {
  return {
    time,
    ball: null,
    tracked: null,
    speed: 0,
    rods: [],
    lanes: null,
    positions: null,
    straightOpen: false,
    measured: null,
    event: null,
    goal: null,
    ...patch,
  };
}

describe('scouting', () => {
  it('counts open straight lines past goalie and 2-man rod while the 3-man rod has the ball', () => {
    const scouting = new Scouting(table, 'away');
    const rods = observations({6: [224, 456], 7: [340]});
    const lanes = {rod: rod(5), lanes: []};
    scouting.add(frame(0, {rods, lanes}));
    scouting.add(frame(0.05, {rods, lanes}));
    const report = scouting.report();
    expect(report.seconds).toBeCloseTo(0.05, 5);
    const at = (y: number) =>
      report.open.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a));
    expect(at(340).share).toBe(0);
    expect(at(275).share).toBe(1);
    expect(Math.max(...report.goalie.map((b) => b.share))).toBe(1);
  });

  it('finds the goalie moving in a fixed pattern and a regular rhythm', () => {
    const scouting = new Scouting(table, 'away');
    const lanes = {rod: rod(5), lanes: []};
    // Middle, far, middle, near – each held for half a second, twice.
    const pattern = [340, 410, 340, 270, 340, 410, 340, 270, 340];
    let time = 0;
    for (const y of pattern) {
      for (let k = 0; k < 10; k++) {
        scouting.add(frame(time, {rods: observations({6: [224, 456], 7: [y]}), lanes}));
        time += 0.05;
      }
    }
    const report = scouting.report();
    expect(report.sequences[0]!.zones).toEqual(['middle', 'far', 'middle']);
    expect(report.transitions.far.middle).toBe(2);
    expect(report.transitions.near.middle).toBe(2);
    expect(report.dwell!.mean).toBeCloseTo(0.5, 1);
    expect(report.dwell!.variation).toBeLessThan(0.3);
  });

  it('collects the pass options of the scouted 5-man rod', () => {
    const scouting = new Scouting(table, 'away');
    const from = {x: rod(4).x - 30, y: 300};
    scouting.add(
      frame(0, {
        event: {
          time: 0,
          speedKmh: 15,
          rod: rod(4),
          kind: 'pass',
          from,
          to: {x: from.x - 150, y: 300},
          bank: false,
        },
      }),
    );
    scouting.add(
      frame(0.2, {
        ball: {x: rod(2).x - 20, y: 300},
        lanes: {rod: rod(2), lanes: []},
      }),
    );
    const report = scouting.report();
    expect(report.passes).toBe(1);
    expect(report.passOptions[0]).toMatchObject({
                                                  line: 'straight',
                                                  zone: 'middle',
                                                  count: 1,
                                                  successes: 1,
                                                });
  });

  it('adds up recordings of a player', () => {
    const record = () => {
      const scouting = new Scouting(table, 'away');
      const rods = observations({6: [224, 456], 7: [340]});
      const lanes = {rod: rod(5), lanes: []};
      for (let t = 0; t <= 0.5; t += 0.05) {
        scouting.add(frame(t, {rods, lanes}));
      }
      return scouting.snapshot();
    };
    const one = record();
    const both = mergeScoutingData([one, record()])!;
    expect(both.seconds).toBeCloseTo(2 * one.seconds, 5);
    const share = (data: typeof one) => scoutingReport(data, table).open.map((b) => b.share);
    expect(share(both)).toEqual(share(one));
  });

  it('shows a team scouted from the other side as seen by the observer', () => {
    // Home goalie at y = 300, near the home handles: for the away observer that is far away.
    const scouting = new Scouting(table, 'home');
    const rods = observations({0: [300], 1: [224, 456]});
    const lanes = {rod: rod(2), lanes: []};
    for (let t = 0; t <= 0.5; t += 0.05) {
      scouting.add(frame(t, {rods, lanes}));
    }
    const goalie = scouting.report().goalie;
    const peak = goalie.findIndex((b) => b.share === Math.max(...goalie.map((g) => g.share)));
    expect(peak).toBeGreaterThan((2 * goalie.length) / 3);
  });

  it('counts the shots of the scouted 3-man rod with their third and goals', () => {
    const scouting = new Scouting(table, 'away');
    // The away 3-man rod shoots straight at the home goal, low y: near the home observer.
    const from = {x: rod(2).x - 30, y: 300};
    scouting.add(
      frame(0, {
        event: {
          time: 0,
          speedKmh: 40,
          rod: rod(2),
          kind: 'shot',
          from,
          to: {x: from.x - 200, y: 300},
          bank: false,
        },
      }),
    );
    scouting.add(frame(0.3, {goal: 'away'}));
    const report = scouting.report();
    expect(report.shots).toBe(1);
    expect(report.goals).toBe(1);
    expect(report.shotZones.find((z) => z.zone === 'near')).toMatchObject({count: 1, goals: 1});
    expect(report.maxKmh).toBe(40);
  });

  it('measures how long the 3-man rod waits before it shoots, pulls included', () => {
    const scouting = new Scouting(table, 'away');
    const attack = rod(2);
    const lanes = {rod: attack, lanes: []};
    // Under control from 1 s on, pulled sideways at 1.5 s, shot at 3.2 s.
    for (let t = 1; t < 3.2; t += 0.05) {
      const y = t < 1.5 ? 300 : 300 + (t - 1.5) * 40;
      const speed = t >= 1.5 && t < 1.8 ? 1500 : 0;
      scouting.add(frame(t, {ball: {x: attack.x - 25, y}, speed, lanes}));
    }
    const from = {x: attack.x - 25, y: 360};
    scouting.add(
      frame(3.3, {
        event: {
          time: 3.2,
          speedKmh: 30,
          rod: attack,
          kind: 'shot',
          from,
          to: {x: from.x - 250, y: 360},
          bank: false,
        },
      }),
    );
    scouting.add(frame(5, {}));
    const [shot] = scouting.snapshot().shots!;
    expect(shot!.time).toBe(3.2);
    expect(shot!.hold).toBeCloseTo(2.2, 1);
    expect(scouting.report().avgHoldShot).toBeCloseTo(2.2, 1);
  });

  it('does not count the estimated place of a covered ball as time in control', () => {
    const scouting = new Scouting(table, 'away');
    const attack = rod(2);
    const from = {x: attack.x - 25, y: 300};
    const lanes = {rod: attack, lanes: []};
    for (let t = 0; t < 1; t += 0.05)
      scouting.add(frame(t, {ball: null, tracked: from, coveredBall: true, lanes}));
    const event = {time: 1, speedKmh: 30, rod: attack, kind: 'shot' as const, bank: false};
    scouting.add(frame(1.05, {event: {...event, from, to: {x: from.x - 250, y: 300}}}));
    scouting.add(frame(3, {}));
    const [shot] = scouting.snapshot().shots!;
    expect(shot).toBeDefined();
    expect(shot!.hold).toBeUndefined();
  });

  it('keeps the shots of every rod, while the scouting views show the 3-man rod', () => {
    const scouting = new Scouting(table, 'away');
    const from = {x: rod(6).x - 30, y: 300};
    scouting.add(
      frame(0, {
        event: {
          time: 0,
          speedKmh: 30,
          rod: rod(6),
          kind: 'shot',
          from,
          to: {x: from.x - 400, y: 300},
          bank: false,
        },
      }),
    );
    scouting.add(frame(2, {}));
    expect(scouting.snapshot().shots).toMatchObject([{role: 'defense'}]);
    expect(scouting.report().shots).toBe(0);
  });

  it('gives a striker passes and front shots, a defender the goalie and the back shots', () => {
    const data = {
      ...new Scouting(table, 'away').snapshot(),
      seconds: 10,
      goalieTime: [1, 2, 3],
      passes: [{from: 'near', line: 'straight', zone: 'middle', success: true}],
      shots: [
        {
          role: 'attack',
          zone: 'near',
          setup: 'stand',
          pinned: false,
          line: 'straight',
          speedKmh: 30,
          scored: true,
        },
        {
          role: 'goalie',
          zone: 'far',
          setup: 'stand',
          pinned: false,
          line: 'bank',
          speedKmh: 40,
          scored: false,
        },
      ],
    } as ScoutingData;
    const striker = slicePositions(data, {attack: true, defense: false});
    expect(striker.seconds).toBe(0);
    expect(striker.goalieTime).toEqual([0, 0, 0]);
    expect(striker.passes).toHaveLength(1);
    expect(striker.shots!.map((s) => s.role)).toEqual(['attack']);
    const defender = slicePositions(data, {attack: false, defense: true});
    expect(defender.seconds).toBe(10);
    expect(defender.passes).toHaveLength(0);
    expect(defender.shots!.map((s) => s.role)).toEqual(['goalie']);
  });

  it('ignores frames where the ball is elsewhere', () => {
    const scouting = new Scouting(table, 'away');
    const lanes = {rod: rod(3), lanes: []};
    scouting.add(frame(0, {rods: observations({7: [340]}), lanes}));
    scouting.add(frame(0.05, {rods: observations({7: [340]}), lanes}));
    expect(scouting.report().seconds).toBe(0);
  });
});

describe('table measurement', () => {
  it('turns a rod slid from stop to stop into stroke and figure positions at the handle stop', () => {
    const measurement = new TableMeasurement(table);
    // Slid from stop to stop, with one misread position beyond the stop.
    measurement.add(table.rods.map((r) => (r.index === 1 ? [224 - 240, 456 - 240] : null)));
    for (let offset = -189; offset <= 189; offset += 0.5) {
      measurement.add(table.rods.map((r) => (r.index === 1 ? [224 + offset, 456 + offset] : null)));
    }
    const defence = measurement.results()[1]!;
    expect(defence.stroke).toBeCloseTo(378, -1);
    defence.figures!.forEach((y, k) => expect(Math.abs(y - [35, 267][k]!)).toBeLessThan(5));
    expect(defence.complete).toBe(true);
    expect(measurement.configSnippet()).toContain("role: 'defense'");
    // Rods without a measurement keep the dimensions of the table being measured.
    const rows = new TableMeasurement(TORNADO).configSnippet().split('\n').slice(1, -1);
    const configured = rows.map((row) => row.match(/figures: \[(.*)\]/)![1]!.split(',').length);
    expect(configured).toEqual([3, 2, 3, 5, 5, 3, 2, 3]);
    const [first] = rows.map((row) => row.match(/figures: \[(.*)\], stroke: (.*) }/)!);
    const goalies = first![1]!.split(',').map((d) => +d + +first![2]! / 2);
    goalies.forEach((y, i) => expect(y).toBeCloseTo(TORNADO.rods[0]!.figures[i]! / 10));
  });
});

describe('automatic calibration', () => {
  it('finds the corners of the field, bridging a rod across it', () => {
    const width = 400;
    const height = 300;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      const y = Math.floor(i / width);
      const field = x >= 100 && x < 300 && y >= 50 && y < 250;
      const rodLine = field && y >= 148 && y < 152;
      data.set(
        rodLine ? [165, 165, 170, 255] : field ? [58, 106, 88, 255] : [21, 21, 21, 255],
        i * 4,
      );
    }
    const corners = findFieldCorners({data, width, height})!;
    expect(corners).toHaveLength(4);
    for (const [cx, cy] of [
      [100, 50],
      [300, 50],
      [300, 250],
      [100, 250],
    ]) {
      const nearest = Math.min(...corners.map((c) => Math.hypot(c.x - cx!, c.y - cy!)));
      expect(nearest).toBeLessThan(6);
    }
  });
  it('finds the corners to within a pixel, also one a rod hides', () => {
    // A field seen at a slant, drawn with soft (supersampled) edges; a rod lies over one corner.
    const width = 400;
    const height = 300;
    const corners = [
      {x: 121.3, y: 52.6},
      {x: 283.8, y: 47.2},
      {x: 318.4, y: 251.7},
      {x: 88.9, y: 244.1},
    ];
    const inside = (x: number, y: number) =>
      corners.every((a, i) => {
        const b = corners[(i + 1) % 4]!;
        return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0;
      });
    const onRod = (x: number, y: number) => Math.abs(y - (52.6 + (x - 121.3) * 0.02)) < 3;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        let rgb = [0, 0, 0];
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            const x = px + (sx + 0.5) / 4;
            const y = py + (sy + 0.5) / 4;
            const colour = onRod(x, y)
                           ? [165, 165, 170]
                           : inside(x, y)
                             ? [58, 106, 88]
                             : [21, 21, 21];
            rgb = rgb.map((v, k) => v + colour[k]! / 16);
          }
        }
        data.set([...rgb.map(Math.round), 255], (py * width + px) * 4);
      }
    }
    const found = findFieldCorners({data, width, height})!;
    for (const corner of corners) {
      const nearest = Math.min(...found.map((c) => Math.hypot(c.x - corner.x, c.y - corner.y)));
      expect(nearest).toBeLessThan(1);
    }
  });
  it('finds the rod ends of a camera from above from the rods it sees', () => {
    // Camera 1.4 m above the table centre: things at rod height appear larger, so the rods sit
    // further out in the picture than the field mapping alone would put them.
    const width = 480;
    const height = 300;
    const distance = 1400;
    const focal = 0.4 * distance;
    const image = (x: number, y: number, z: number) => ({
      x: width / 2 + ((x - table.length / 2) * focal) / (distance - z),
      y: height / 2 + ((y - table.width / 2) * focal) / (distance - z),
    });
    const data = new Uint8ClampedArray(width * height * 4);
    const corner0 = image(0, 0, 0);
    const corner2 = image(table.length, table.width, 0);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      const y = Math.floor(i / width);
      const field = x >= corner0.x && x < corner2.x && y >= corner0.y && y < corner2.y;
      data.set(field ? [58, 106, 88, 255] : [21, 21, 21, 255], i * 4);
    }
    // The rods, also over the walls on both sides.
    for (const r of table.rods) {
      const at = image(r.x, 0, table.rodHeight).x;
      for (let y = 0; y < height; y++) {
        for (let x = Math.round(at) - 1; x <= Math.round(at) + 1; x++) {
          data.set([190, 190, 195, 255], (y * width + x) * 4);
        }
      }
    }
    const corners = tableCorners(table).map((p) => {
      const q = image(p.x, p.y, 0);
      return {x: q.x / width, y: q.y / height};
    });
    const ends = findRodEnds({data, width, height}, table, corners)!;
    rodEndPoints(table).forEach((p, k) => {
      const want = image(p.x, p.y, table.rodHeight);
      expect(Math.hypot(ends[k]!.x * width - want.x, ends[k]!.y * height - want.y)).toBeLessThan(2);
    });
  });
});
