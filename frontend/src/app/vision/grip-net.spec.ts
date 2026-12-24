import {expect, it} from 'vitest';
import {TABLE as table} from './active-table';
import {TableProjection, type FrameResult} from './frame-analyzer';
import {GRIP_SIZE, gripSection, GripWatch} from './grip-net';
import type {ShotEvent} from './shot-detector';
import {shaftEnds} from './table';

const [WIDTH, HEIGHT] = [480, 270];
const calibration = {
  corners: [
    {x: 0.3, y: 0.35},
    {x: 0.7, y: 0.35},
    {x: 0.7, y: 0.65},
    {x: 0.3, y: 0.65},
  ],
};
const projection = new TableProjection(table, calibration, WIDTH, HEIGHT);
const frame = () => ({
  data: new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(20),
  width: WIDTH,
  height: HEIGHT,
});
const attack = (team: 'home' | 'away') =>
  table.rods.find((r) => r.team === team && r.role === 'attack')!;

it.each(['home', 'away'] as const)('shows the handle of %s with the table on the right', (team) => {
  const rod = attack(team);
  const picture = frame();
  const [far, end] = shaftEnds(table, rod, 40);
  // A blue handle.
  for (let mm = 0; mm < table.cabinet.handleLength; mm++) {
    const p = projection.rodToImage({x: rod.x, y: end - Math.sign(end - far) * mm});
    picture.data[(Math.floor(p.y) * WIDTH + Math.floor(p.x)) * 4 + 2] = 220;
  }
  const blue = gripSection(picture, projection, table, rod, 40)!;
  const bright = [...blue.keys()].filter((i) => i < 96 * 64 && blue[i]! > 100);
  const columns = bright.map((i) => i % GRIP_SIZE.width);
  const rows = bright.map((i) => Math.floor(i / GRIP_SIZE.width));
  // 35 % of the handle are left of the middle, the rest is on the side of the table.
  const perMm = GRIP_SIZE.width / 330;
  expect(Math.min(...columns)).toBeCloseTo(48 - 0.35 * 110 * perMm, -1);
  expect(Math.max(...columns)).toBeCloseTo(48 + 0.65 * 110 * perMm, -1);
  expect(Math.min(...rows)).toBeGreaterThan(24);
  expect(Math.max(...rows)).toBeLessThan(40);
});

it('names a grip only if it is clear in several looks before the shot', async () => {
  const rod = attack('home');
  const seen = {rod, figures: rod.figures, seen: [true, true, true]};
  const watch = async (logits: number[], looks: number, from = 0) => {
    const grips = new GripWatch(table);
    let asked = 0;
    const net = async () => {
      asked++;
      return Float32Array.from(logits);
    };
    for (let i = 0; i < looks * 10; i++) {
      const ball = i ? null : {x: rod.x + 20, y: 300};
      const result = {time: from + i / 50, ball, tracked: null, rods: [seen]};
      await grips.observe(net, frame(), projection, result as unknown as FrameResult);
    }
    return [grips.before({time: 1, rod} as ShotEvent), asked];
  };
  expect(await watch([0, 3, 0, 0, 0], 5)).toEqual(['open', 5]);
  expect(await watch([0, 0, 3, 0, 0], 5)).toEqual(['wrist', 5]);
  expect(await watch([1, 2, 0, 0, 1], 5)).toEqual([undefined, 5]);
  expect(await watch([0, 3, 0, 0, 0], 2)).toEqual([undefined, 2]);
  // Seen long before the shot or after it.
  expect(await watch([0, 3, 0, 0, 0], 5, -3)).toEqual([undefined, 5]);
  expect(await watch([0, 3, 0, 0, 0], 5, 1.1)).toEqual([undefined, 5]);
});
