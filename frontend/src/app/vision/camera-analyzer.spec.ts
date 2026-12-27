import {afterEach, describe, expect, it, vi} from 'vitest';
import {tableCorners, type Calibration} from './calibration';
import {CameraAnalyzer} from './camera-analyzer';
import type {Rgb} from './color';
import {FrameAnalyzer, outsideView} from './frame-analyzer';
import {applyHomography, computeHomography, distance, type Point} from './geometry';
import {DEFAULT_LANE_OPTIONS} from './lanes';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';
import {locateTable, NET_SIZE, shrink, type NetOutput} from './table-net';

const [WIDTH, HEIGHT] = [320, 180];
const {length: L, width: W, rodHeight} = table;
type Vec3 = [number, number, number];

/** A camera above the table (mm from its middle) that looks at `target`. */
function camera(at: Vec3, focal: number, target: Vec3 = [0, 0, 0]) {
  const norm = (v: Vec3) => v.map((c) => c / Math.hypot(...v)) as Vec3;
  const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const ahead = norm(target.map((c, i) => c - at[i]!) as Vec3);
  const right = norm(cross(ahead, [0, 0, 1]));
  const down = cross(ahead, right);
  /** Normalised to the picture. */
  const project = ({x, y}: Point, z = 0): Point => {
    const v = [x - L / 2 - at[0], y - W / 2 - at[1], z - at[2]];
    const along = (axis: Vec3) => axis.reduce((sum, c, i) => sum + c * v[i]!, 0);
    const scale = focal / along(ahead);
    return {x: 0.5 + along(right) * scale, y: 0.5 + (along(down) * scale * WIDTH) / HEIGHT};
  };
  const sideways = Math.abs(at[1]) > Math.abs(at[0]);
  const near = sideways ? Math.sign(at[1]) : Math.sign(at[0]);
  // The network knows no home goal. It starts at the top or left of the picture.
  const spot = (along: number, across: number): Point =>
    sideways
      ? near < 0
        ? {x: along * L, y: W - across * W}
        : {x: L - along * L, y: across * W}
      : near > 0
        ? {x: along * L, y: across * W}
        : {x: L - along * L, y: W - across * W};
  const field = sideways
    ? [spot(0, 0), spot(1, 0), spot(1, 1), spot(0, 1)]
    : [spot(0, 0), spot(0, 1), spot(1, 1), spot(1, 0)];
  const rods = table.rods.flatMap(({x}) => [0, 1].map((u) => spot(x / L, u)));
  const points = [
    ...field.map((p) => project(p)),
    ...[...rods, spot(0.1, 0.5), spot(0.9, 0.5)].map((p) => project(p, rodHeight)),
  ];

  /** What the network answers. `miss` moves single points (picture widths). */
  const answer = (miss: Record<number, Point> = {}): NetOutput => {
    const [columns, lines] = [NET_SIZE.width / 4, NET_SIZE.height / 4];
    const heat = new Float32Array(22 * columns * lines);
    const num = new Float32Array(25).fill(-9);
    num[22] = 9;
    num[23] = sideways ? 9 : -9;
    points.forEach((p, map) => {
      if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) {
        num[map] = 20;
        return;
      }
      const x = (p.x + (miss[map]?.x ?? 0)) * columns - 0.5;
      const y = ((p.y * HEIGHT) / WIDTH + (miss[map]?.y ?? 0)) * columns - 0.5;
      for (let i = 0; i < columns * lines; i++)
        heat[map * columns * lines + i] =
          9 - ((i % columns) - x) ** 2 - (Math.floor(i / columns) - y) ** 2;
    });
    return {heat, num};
  };

  const pixels = (p: Point) => ({x: p.x * WIDTH, y: p.y * HEIGHT});
  const plane = (z: number) => {
    const corners = tableCorners(table);
    return computeHomography(
      corners.map((p) => pixels(project(p, z))),
      corners,
    );
  };
  const [floor, shafts] = [plane(0), plane(rodHeight)];
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const at = {x: (i % WIDTH) + 0.5, y: Math.floor(i / WIDTH) + 0.5};
    let rgb = [30 + (at.x % 40), 28, 40];
    const p = applyHomography(floor, at);
    if (p.x >= 0 && p.x < L && p.y >= 0 && p.y < W) {
      const line =
        Math.abs(p.x - L / 2) < 6 || Math.abs(distance(p, {x: L / 2, y: W / 2}) - 90) < 6;
      rgb = line ? [220, 220, 220] : [45, 135, 70];
    }
    const q = applyHomography(shafts, at);
    const rod = table.rods.find((r) => Math.abs(q.x - r.x) < 20);
    if (rod && q.y > -80 && q.y < W + 80) {
      if (Math.abs(q.x - rod.x) < 8) rgb = [120, 120, 120];
      if (rod.figures.some((y) => Math.abs(y - q.y) < 18))
        rgb = rod.team === 'home' ? [30, 50, 190] : [190, 30, 30];
    }
    data.set([...rgb, 255], 4 * i);
  }
  const corners = tableCorners(table).map((p) => project(p));
  return {frame: {data, width: WIDTH, height: HEIGHT}, answer, corners};
}

const main = camera([1500, 0, 2300], 1.3);
const opposite = camera([300, 1600, 2000], 1.2);
const closeUp = camera([900, 100, 1100], 1.3, [-250, 0, 0]);
const base: Calibration = {
  corners: main.corners,
  homeColor: {r: 30, g: 50, b: 190},
  awayColor: {r: 190, g: 30, b: 30},
};

const worst = (found: readonly Point[], real: readonly Point[]) =>
  Math.max(...found.map((p, i) => distance(p, real[i]!)));

describe('table network', () => {
  it('averages the covered pixels when it scales a picture down', () => {
    const data = new Uint8ClampedArray([0, 90, 30, 255, 30, 90, 60, 255, 60, 90, 90, 255]);
    const small = shrink({data, width: 3, height: 1}, 2, 1);
    expect([...small].map(Math.round)).toEqual([10, 90, 40, 50, 90, 80]);
  });

  it('keeps the table rigid when the network misses single points', async () => {
    const answer = main.answer({2: {x: 0.03, y: -0.02}, 9: {x: 0.05, y: 0}});
    const located = await locateTable(async () => answer, main.frame, table);
    if (located.state !== 'found') throw new Error(located.state);
    expect(worst(located.calibration.corners, main.corners)).toBeLessThan(0.008);
    expect(located.calibration.homeColor!.b).toBeGreaterThan(located.calibration.homeColor!.r);
  });

  it('gives a second camera the home goal of the first one', async () => {
    const net = async () => opposite.answer();
    const located = await locateTable(net, opposite.frame, table, base);
    if (located.state !== 'found') throw new Error(located.state);
    expect(worst(located.calibration.corners, opposite.corners)).toBeLessThan(0.005);
  });

  it('wants the whole table in the picture', async () => {
    const nothing = main.answer();
    nothing.num[22] = -3;
    expect(await locateTable(async () => nothing, main.frame, table)).toEqual({state: 'none'});
    const part = await locateTable(async () => closeUp.answer(), closeUp.frame, table);
    expect(part).toEqual({state: 'partial'});
  });
});

describe('several cameras', () => {
  afterEach(() => vi.restoreAllMocks());
  function recording(available = true) {
    let asked = 0;
    let onAir = main;
    let time = 0;
    const net = async () => {
      asked++;
      return onAir.answer();
    };
    const analyzer = new CameraAnalyzer(table, base, WIDTH, HEIGHT, DEFAULT_LANE_OPTIONS, () =>
      available ? net : null,
    );
    /** The camera of every frame: 0 for the calibrated one, null for none. */
    const show = async (shot: typeof main, seconds: number) => {
      onAir = shot;
      const views: (number | null)[] = [];
      let goals = 0;
      let calibration: Calibration | undefined;
      for (const end = time + seconds; time < end - 0.01; time += 0.1) {
        const result = await analyzer.process(shot.frame, time);
        views.push(result.outsideView ? null : (result.view?.id ?? 0));
        calibration = result.view?.calibration;
        if (result.goal) goals++;
      }
      return {views, calibration, goals};
    };
    return {show, seek: (to: number) => (time = to), asked: () => asked};
  }

  it('learns a new camera once and recognises both from then on', async () => {
    const {show, asked} = recording();
    expect(new Set((await show(main, 1.5)).views)).toEqual(new Set([0]));
    const learned = await show(opposite, 2);
    expect(learned.views.at(-1)).toBe(1);
    expect(worst(learned.calibration!.corners, opposite.corners)).toBeLessThan(0.005);
    const before = asked();
    for (const [shot, id] of [
      [main, 0],
      [opposite, 1],
      [main, 0],
    ] as const) {
      const {views} = await show(shot, 1);
      expect(views.slice(6)).toEqual([id, id, id, id]);
    }
    expect(asked()).toBe(before);
  });

  it('pauses while only a part of the table is visible', async () => {
    const {show} = recording();
    await show(main, 1.5);
    expect((await show(closeUp, 2)).views.slice(5)).toEqual(Array(15).fill(null));
    expect((await show(main, 1)).views.at(-1)).toBe(0);
  });

  it('ignores a single different picture', async () => {
    const {show, asked} = recording();
    await show(main, 1.6);
    const before = asked();
    await show(closeUp, 0.1);
    expect((await show(main, 1)).views).toEqual(Array(10).fill(0));
    expect(asked()).toBe(before);
  });

  it('uses the first reading of a paused picture after a seek', async () => {
    const {show, seek} = recording();
    await show(main, 1.5);
    seek(60);
    await show(opposite, 0.1);
    seek(60);
    expect((await show(opposite, 0.1)).views).toEqual([1]);
  });

  it('counts a goal repeated by another camera once', async () => {
    let scored = false;
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation((_, time) => {
      const goal = scored ? null : 'home';
      scored = true;
      return {...outsideView(table, time, goal), outsideView: false};
    });
    const {show} = recording();
    expect((await show(main, 2)).goals).toBe(1);
    await show(opposite, 2);
    scored = false;
    expect((await show(opposite, 1)).goals).toBe(0);
    // Long after the first one it is a goal of its own.
    await show(opposite, 10);
    scored = false;
    expect((await show(opposite, 1)).goals).toBe(1);
  });

  it('supposes a hidden ball, looks there first and leaves the measurement alone', async () => {
    const rods = table.rods.map((rod) => ({
      rod,
      figures: rod.figures,
      seen: rod.figures.map(() => true),
      raised: false,
    }));
    let ball: Point | null = {x: 400, y: 300};
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation(
      (_, time) => ({time, rods, ball, tracked: null, goal: null}) as never,
    );
    let [share, heat, looks] = [9, -9, 0];
    const helpers = {
      hidden: async () => {
        const score = new Float32Array(56).fill(-9);
        score[0] = 9;
        // The second most likely place is a little less likely.
        score[20] = share;
        return {score, shift: new Float32Array(112)};
      },
      ball: async () => {
        looks++;
        return {heat: new Float32Array(576).fill(heat), none: Float32Array.of(0)};
      },
    };
    const analyzer = new CameraAnalyzer(
      table,
      base,
      WIDTH,
      HEIGHT,
      DEFAULT_LANE_OPTIONS,
      () => null,
      () => helpers,
    );
    const at = async (time: number) => analyzer.process(main.frame, time);
    expect((await at(0)).guess).toBeUndefined();
    expect(looks).toBe(0);
    ball = null;
    // Two places are equally likely and the ball network sees nothing at either.
    share = 9.1;
    expect((await at(0.1)).guess?.x).toBeGreaterThan(300);
    // The third look goes to a part of the field.
    expect(looks).toBe(3);
    share = -9;
    const sure = await at(0.2);
    expect(Math.abs(sure.guess!.x - table.rods[0]!.x)).toBeLessThan(23);
    expect([sure.ball, sure.tracked]).toEqual([null, null]);
    // It sees the ball: that place counts from now on.
    heat = 5;
    expect((await at(0.3)).guess).toBeDefined();
  });

  it('finds the ball anywhere on the field and drops a wrong estimate', async () => {
    const rods = table.rods.map((rod) => ({rod, figures: rod.figures, seen: [], raised: false}));
    const [wrong, right] = [
      {x: 300, y: 200},
      {x: 850, y: 480},
    ];
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation(
      (_, time) =>
        ({time, rods, ball: null, tracked: wrong, estimatedPin: true, goal: null}) as never,
    );
    const helpers = {
      // It knows the ball by its colour, which nothing else in the picture has.
      ball: async (patch: Float32Array) => {
        const plane = patch.length / 4;
        const heat = new Float32Array(576).fill(-9);
        for (let i = 0; i < plane; i++)
          if (patch[i]! > 230 && patch[plane + i]! < 60 && patch[2 * plane + i]! > 230)
            heat[Math.floor(i / 96 / 4) * 24 + Math.floor((i % 96) / 4)] = 9;
        return {heat, none: Float32Array.of(0)};
      },
    };
    const analyzer = new CameraAnalyzer(
      table,
      base,
      WIDTH,
      HEIGHT,
      DEFAULT_LANE_OPTIONS,
      () => null,
      () => helpers,
    );
    const {frame} = main;
    const clear = await analyzer.process(frame, 0);
    expect([clear.tracked, clear.guess]).toEqual([wrong, undefined]);
    const data = new Uint8ClampedArray(frame.data);
    const at = analyzer.camera.ballToImage(right);
    for (let y = -2; y <= 2; y++)
      for (let x = -2; x <= 2; x++)
        data.set([255, 0, 255], 4 * (Math.round(at.y + y) * WIDTH + Math.round(at.x + x)));
    let result = clear;
    let pictures = 0;
    while (!result.guess && ++pictures < 40)
      result = await analyzer.process({...frame, data}, pictures / 30);
    // Once round the field, two places at a time besides the estimate, and once more to be sure.
    expect(pictures).toBeLessThan(20);
    expect(distance(result.guess!, right)).toBeLessThan(25);
    expect([result.ball, result.tracked, result.estimatedPin]).toEqual([null, null, false]);
  });

  it('gives up a learned ball colour the network keeps contradicting, but never a chosen one', async () => {
    const reject = vi.spyOn(FrameAnalyzer.prototype, 'rejectBallColor');
    let picture = 0;
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation((_, time) => {
      // The "ball" jumps from figure to figure and rests at each for ten pictures.
      const ball = {x: 200 + 150 * (Math.floor(picture++ / 10) % 6), y: 340};
      const detectedColor = {r: 200, g: 157, b: 0};
      return {...outsideView(table, time), outsideView: false, detectedColor, ball, tracked: ball};
    });
    const run = async (sees: boolean, pictures: number, ballColor?: Rgb) => {
      const heat = new Float32Array(576).fill(-12);
      if (sees) heat[12 * 24 + 12] = 12;
      const net = async () => ({heat, none: Float32Array.of(0)});
      const analyzer = new CameraAnalyzer(
        table,
        {...base, ballColor},
        WIDTH,
        HEIGHT,
        DEFAULT_LANE_OPTIONS,
        () => null,
        () => ({ball: net}),
      );
      picture = 0;
      reject.mockClear();
      for (let i = 0; i < pictures; i++) await analyzer.process(main.frame, i / 30);
      return reject.mock.calls.length;
    };
    expect(await run(false, 90)).toBe(0); // Nine places may all be hidden balls.
    expect(await run(false, 130)).toBe(1);
    expect(await run(true, 300)).toBe(0);
    expect(await run(false, 300, {r: 255, g: 220, b: 60})).toBe(0);
  });

  it('cancels a goal while the ball network sees the ball on the field', async () => {
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation((_, time) => ({
      ...outsideView(table, time, 'home'),
      outsideView: false,
    }));
    const goal = async (heat: number, cell: number, looks = Infinity) => {
      const net = async () => {
        const map = new Float32Array(576).fill(-12);
        if (looks-- > 0) map[cell] = heat;
        return {heat: map, none: Float32Array.of(0)};
      };
      const analyzer = new CameraAnalyzer(
        table,
        base,
        WIDTH,
        HEIGHT,
        DEFAULT_LANE_OPTIONS,
        () => null,
        () => ({ball: net}),
      );
      return (await analyzer.process(main.frame, 0)).goal;
    };
    const middle = 12 * 24 + 12;
    expect(await goal(12, middle)).toBeNull();
    expect(await goal(-12, middle)).toBe('home');
    // It is not sure.
    expect(await goal(1, middle)).toBe('home');
    // The first look goes to the corner of the field. This ball lies beyond it, in the counter.
    expect(await goal(12, 23 * 24, 1)).toBe('home');
  });

  it('ignores something at rest that the network keeps rejecting, but no moving ball', async () => {
    const ignore = vi.spyOn(FrameAnalyzer.prototype, 'ignore');
    let [step, picture] = [0, 0];
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation((_, time) => {
      const ball = {x: 300 + step * picture++, y: 340};
      return {...outsideView(table, time), outsideView: false, ball, tracked: ball};
    });
    const run = async (sees: boolean, speed: number) => {
      const heat = new Float32Array(576).fill(-12);
      if (sees) heat[12 * 24 + 12] = 12;
      const net = async () => ({heat, none: Float32Array.of(0)});
      const analyzer = new CameraAnalyzer(
        table,
        base,
        WIDTH,
        HEIGHT,
        DEFAULT_LANE_OPTIONS,
        () => null,
        () => ({ball: net}),
      );
      [step, picture] = [speed, 0];
      ignore.mockClear();
      for (let i = 0; i < 30; i++) await analyzer.process(main.frame, i / 30);
      return ignore.mock.calls.length;
    };
    expect(await run(false, 0)).toBe(1);
    expect(await run(true, 0)).toBe(0);
    expect(await run(false, 5)).toBe(0);
  });

  it('checks the chosen colour and confirms another place twice for display only', async () => {
    const ball = {x: 850, y: 480};
    const ballColor = {r: 200, g: 50, b: 45};
    vi.spyOn(FrameAnalyzer.prototype, 'process').mockImplementation((_, time) => ({
      ...outsideView(table, time),
      outsideView: false,
      detectedColor: {r: 230, g: 210, b: 45},
      ball,
      tracked: ball,
    }));
    let enabled = true;
    let calls = 0;
    const net = async (patch: Float32Array) => {
      const n = patch.length / 4;
      const diff = Math.hypot(patch[2 * n]! - 200, patch[n]! - 50, patch[0]! - 45);
      expect(patch[3 * n]).toBeCloseTo(Math.max(0, 255 - 1.2 * diff));
      const heat = new Float32Array(576).fill(-12);
      if (++calls > 2) heat[12 * 24 + 12] = 12;
      return {heat, none: Float32Array.of(0)};
    };
    const analyzer = new CameraAnalyzer(
      table,
      {...base, ballColor},
      WIDTH,
      HEIGHT,
      DEFAULT_LANE_OPTIONS,
      () => null,
      () => (enabled ? {ball: net} : {}),
    );
    for (let i = 0; i < 11; i++)
      expect((await analyzer.process(main.frame, i / 30)).guess).toBeUndefined();
    const result = await analyzer.process(main.frame, 11 / 30);
    expect(distance(result.guess!, ball)).toBeGreaterThan(60);
    expect(result.ball).toBe(ball);
    expect(result.tracked).toBe(ball);
    expect(calls).toBe(4);
    enabled = false;
    expect((await analyzer.process(main.frame, 12 / 30)).guess).toBeUndefined();
    enabled = true;
    expect((await analyzer.process(main.frame, 13 / 30)).guess).toBeUndefined();
    expect(calls).toBe(4);
  });

  it('works like before without the network', async () => {
    const {show} = recording(false);
    expect((await show(main, 1)).views).toEqual(Array(10).fill(0));
    expect((await show(opposite, 1)).views).toEqual(Array(10).fill(0));
  });
});
