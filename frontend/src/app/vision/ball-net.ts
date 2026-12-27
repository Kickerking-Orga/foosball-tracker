import type {FrameData, Rgb} from './color';
import type {TableProjection} from './frame-analyzer';
import {distance, type Point} from './geometry';

/** Side of the square section the network looks at. The ball is always `BALL` pixels wide in it. */
export const PATCH = 96;
const BALL = 14;
/** One cell of the answer covers this many pixels. */
const STRIDE = 4;
const CELLS = PATCH / STRIDE;
/** The place is read from the cells this close to the brightest one. */
const PEAK_RADIUS = 2;
/** Without a colour in the calibration the ball is taken for white. */
const WHITE: Rgb = {r: 250, g: 250, b: 245};

export interface BallOutput {
  /** Logits of all cells. */
  heat: Float32Array;
  /** Logit of "no ball in this section". */
  none: Float32Array;
}
export type BallNet = (patch: Float32Array) => Promise<BallOutput>;

/** Cuts a square out of the picture and scales it to `PATCH` pixels. */
export function section({data, width, height}: FrameData, centre: Point, side: number): FrameData {
  const step = side / PATCH;
  const patch = new Uint8ClampedArray(PATCH * PATCH * 4);
  const clamp = (value: number, size: number) => Math.max(0, Math.min(size - 1, value));
  for (let y = 0, o = 0; y < PATCH; y++) {
    const v = clamp(centre.y - side / 2 + (y + 0.5) * step - 0.5, height);
    const [row, fy] = [Math.floor(v), v % 1];
    const below = Math.min(height - 1, row + 1);
    for (let x = 0; x < PATCH; x++, o += 4) {
      const u = clamp(centre.x - side / 2 + (x + 0.5) * step - 0.5, width);
      const [column, fx] = [Math.floor(u), u % 1];
      const right = Math.min(width - 1, column + 1);
      for (let c = 0; c < 4; c++) {
        const a = (row * width + column) * 4 + c,
          b = (below * width + column) * 4 + c,
          dx = 4 * (right - column);
        patch[o + c] =
          (data[a]! * (1 - fx) + data[a + dx]! * fx) * (1 - fy) +
          (data[b]! * (1 - fx) + data[b + dx]! * fx) * fy;
      }
    }
  }
  return {data: patch, width: PATCH, height: PATCH};
}

/** Blue, green, red and the nearness to the ball colour, one plane after the other. */
export function ballInput({data}: FrameData, {r, g, b}: Rgb = WHITE): Float32Array {
  const plane = PATCH * PATCH;
  const input = new Float32Array(4 * plane);
  for (let i = 0; i < plane; i++) {
    const [red, green, blue] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
    input[i] = blue;
    input[plane + i] = green;
    input[2 * plane + i] = red;
    input[3 * plane + i] = Math.max(
      0,
      255 - 1.2 * Math.sqrt((red - r) ** 2 + (green - g) ** 2 + (blue - b) ** 2),
    );
  }
  return input;
}

/** Place (pixels of the section) and probability of the ball. */
export function readBall({heat, none}: BallOutput): {p: Point; share: number} {
  let best = 0;
  for (let i = 1; i < heat.length; i++) if (heat[i]! > heat[best]!) best = i;
  const top = Math.max(heat[best]!, none[0]!);
  let total = Math.exp(none[0]! - top);
  let [sum, x, y] = [0, 0, 0];
  heat.forEach((value, i) => {
    const weight = Math.exp(value - top);
    total += weight;
    const [px, py] = [i % CELLS, Math.floor(i / CELLS)];
    if (
      Math.abs(px - (best % CELLS)) > PEAK_RADIUS ||
      Math.abs(py - Math.floor(best / CELLS)) > PEAK_RADIUS
    )
      return;
    sum += weight;
    x += weight * (px + 0.5);
    y += weight * (py + 0.5);
  });
  return {p: {x: (x / sum) * STRIDE, y: (y / sum) * STRIDE}, share: sum / total};
}

/** Looks for the ball around a table point (mm). The section shows about 12 cm to every side. */
export async function findBall(
  net: BallNet,
  frame: FrameData,
  projection: TableProjection,
  at: Point,
  diameter: number,
  color?: Rgb,
): Promise<{p: Point; share: number}> {
  const centre = projection.ballToImage(at);
  const wide =
    Math.max(
      distance(centre, projection.ballToImage({x: at.x + 10, y: at.y})),
      distance(centre, projection.ballToImage({x: at.x, y: at.y + 10})),
    ) *
    (diameter / 10);
  const side = (wide / BALL) * PATCH;
  const {p, share} = readBall(await net(ballInput(section(frame, centre, side), color)));
  const scale = side / PATCH;
  return {
    p: projection.ballToTable({
      x: centre.x + p.x * scale - side / 2,
      y: centre.y + p.y * scale - side / 2,
    }),
    share,
  };
}
