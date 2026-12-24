import {expect, it} from 'vitest';
import {TABLE as table} from './active-table';
import {ballInput, type BallNet, findBall, PATCH, readBall} from './ball-net';
import {TableProjection} from './frame-analyzer';

const [WIDTH, HEIGHT] = [320, 180];
/** Dark picture with a bright spot. */
function picture(at: {x: number; y: number}) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(20);
  for (let y = -2; y <= 2; y++)
    for (let x = -2; x <= 2; x++)
      data.fill(250, ((at.y + y) * WIDTH + at.x + x) * 4, ((at.y + y) * WIDTH + at.x + x) * 4 + 4);
  return {data, width: WIDTH, height: HEIGHT};
}

/** Stands in for the network: the more a cell looks like the ball, the higher its answer. */
const net: BallNet = async (patch) => {
  const heat = new Float32Array(24 * 24);
  const near = patch.subarray(3 * PATCH * PATCH);
  for (let i = 0; i < near.length; i++)
    heat[Math.floor(i / PATCH / 4) * 24 + Math.floor((i % PATCH) / 4)]! += near[i]! / 255;
  return {heat, none: Float32Array.of(8)};
};

it('finds the ball in a section around the supposed place, given in table coordinates', async () => {
  const calibration = {
    corners: [
      {x: 0.05, y: 0.05},
      {x: 0.95, y: 0.05},
      {x: 0.95, y: 0.95},
      {x: 0.05, y: 0.95},
    ],
  };
  const projection = new TableProjection(table, calibration, WIDTH, HEIGHT);
  const ball = {x: 500, y: 300};
  const at = projection.ballToImage(ball);
  const frame = picture({x: Math.round(at.x), y: Math.round(at.y)});
  const beside = {x: ball.x + 40, y: ball.y - 30};
  const found = await findBall(net, frame, projection, beside, table.ballDiameter);
  expect(found.share).toBeGreaterThan(0.5);
  expect(Math.hypot(found.p.x - ball.x, found.p.y - ball.y)).toBeLessThan(12);
  // Far away there is only the table.
  const empty = await findBall(net, frame, projection, {x: 900, y: 500}, table.ballDiameter);
  expect(empty.share).toBeLessThan(0.3);
});

it('gives the network the colours as blue, green, red and the nearness to the ball colour', () => {
  const data = new Uint8ClampedArray(PATCH * PATCH * 4);
  data.set([240, 200, 30, 255]);
  const input = ballInput({data, width: PATCH, height: PATCH}, {r: 240, g: 200, b: 30});
  const plane = PATCH * PATCH;
  expect([0, 1, 2, 3].map((k) => input[k * plane])).toEqual([30, 200, 240, 255]);
  expect(input[3 * plane + 1]).toBe(0);
});

it('reads the place between two cells', () => {
  const heat = new Float32Array(24 * 24).fill(-20);
  heat[10 * 24 + 5] = heat[10 * 24 + 6] = 5;
  const {p, share} = readBall({heat, none: Float32Array.of(-5)});
  expect(p.x).toBeCloseTo(24);
  expect(p.y).toBeCloseTo(42);
  expect(share).toBeGreaterThan(0.99);
});
