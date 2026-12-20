import {describe, expect, it} from 'vitest';
import {BallPigment} from './ball-pigment';
import {type FrameData, type Rgb} from './color';
import {TABLE} from './active-table';
import {OverRail} from './over-rail';
import type {Point} from './geometry';
import {sameSurface} from './frame-analyzer';

const width = 80,
  height = 72;
const green = {r: 89, g: 147, b: 101};
const red = {r: 187, g: 106, b: 85};
const gold = {r: 205, g: 149, b: 23};
const yellow = {r: 193, g: 182, b: 84};

function image(color: Rgb, x = 40, y = 32, radius = 4): FrameData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const {r, g, b} =
      Math.hypot((i % width) - x, Math.floor(i / width) - y) <= radius ? color : green;
    data.set([r, g, b, 255], 4 * i);
  }
  return {width, height, data};
}

describe('coloured balls', () => {
  const mask = new Uint8Array(width * height).fill(1);
  const find = (detector: BallPigment, frame: FrameData) =>
    detector.find(frame, () => 4, null, new Uint8Array(mask.length));
  it('learns a salmon ball beside the yellow team only after consecutive observations', () => {
    const detector = new BallPigment(mask, undefined, [gold]);
    for (let i = 0; i < 5; i++) expect(find(detector, image(gold))).toBeNull();
    expect(find(detector, image(red, 31))).toBeNull();
    expect(find(detector, image(red, 32))).toBeNull();
    const ball = find(detector, image(red, 33))?.[0];
    expect(ball?.x).toBeCloseTo(33.5);
    expect(detector.detectedColor).toEqual(red);
    expect(find(detector, image(green))).toEqual([]);
    detector.reset();
    expect(detector.active).toBe(false);
    expect(detector.detectedColor).toBeUndefined();
  });

  it('does not reacquire a patch of red print after the actual ball disappears', () => {
    const detector = new BallPigment(mask, red);
    const frame = image(red, 18);
    // A broad sponsor logo and a separate, stationary ball.
    for (let y = 24; y <= 40; y++)
      for (let x = 48; x <= 64; x++) frame.data.set([red.r, red.g, red.b], 4 * (width * y + x));
    for (let i = 0; i < 20; i++) expect(find(detector, frame)?.[0].x).toBeCloseTo(18.5);
    const partial = image(red, 56);
    expect(find(detector, partial)).toEqual([]);
    const crossing = detector.find(partial, () => 4, {x: 56, y: 32}, new Uint8Array(mask.length));
    expect(crossing?.[0].x).toBeCloseTo(56.5);
    detector.reset();
    expect(find(detector, partial)?.[0].x).toBeCloseTo(56.5);
  });

  it('keeps a stationary yellow ball separate from broad moving patches and team colours', () => {
    const detector = new BallPigment(mask, yellow);
    for (let i = 0; i < 8; i++) expect(find(detector, image(yellow))?.[0].y).toBeCloseTo(32.5);
    expect(find(detector, image(red))).toEqual([]);
    expect(find(detector, image(yellow, 40, 32, 14))).toEqual([]);
    expect(detector.movingPixels).toBe(0);
  });

  it('recognises a moving yellow disk blended with green, but not a static tinted patch', () => {
    const detector = new BallPigment(mask, yellow);
    const blurred = image({r: 164, g: 183, b: 122});
    expect(find(detector, blurred)).toEqual([]);
    find(detector, image(green));
    expect(find(detector, blurred)?.[0].x).toBeCloseTo(40.5);
    expect(find(detector, blurred)).toEqual([]);
  });

  it('retains the hue of calibrated yellow in shade and red under direct light', () => {
    const shaded = image({r: 91, g: 96, b: 35});
    expect(find(new BallPigment(mask, yellow), shaded)?.[0]?.x).toBeCloseTo(40.5);
    expect(find(new BallPigment(mask), shaded)).toBeNull();
    const sunlit = image({r: 216, g: 130, b: 111});
    const coral = new BallPigment(mask, {r: 153, g: 101, b: 73});
    expect(find(coral, sunlit)?.[0]?.x).toBeCloseTo(40.5);
    expect(find(coral, image({r: 196, g: 114, b: 138}))).toEqual([]);
  });

  it('rejects dark saturated sponsor ink on a cold start while allowing a tracked crossing', () => {
    const detector = new BallPigment(mask, {r: 150, g: 100, b: 75});
    const print = image({r: 152, g: 60, b: 52});
    expect(find(detector, print)).toEqual([]);
    const across = detector.find(print, () => 4, {x: 40.5, y: 32.5}, new Uint8Array(mask.length));
    expect(across?.[0]?.x).toBeCloseTo(40.5);
    expect(find(detector, image({r: 141, g: 82, b: 66}))?.[0]?.x).toBeCloseTo(40.5);
  });

  it('uses the opposite rims of a split disk only for a recent approach to a known foot', () => {
    const ball = image(yellow);
    for (let y = 28; y <= 36; y++) {
      for (let x = 38; x <= 42; x++) ball.data.set([red.r, red.g, red.b], 4 * (y * width + x));
    }
    const detector = new BallPigment(mask, yellow, [red]);
    const pending = detector.find(ball, () => 4, {x: 40.5, y: 32.5}, new Uint8Array(mask.length));
    expect(pending?.[0]).toMatchObject({strong: false, x: 40.5, y: 32.5});
    expect(find(detector, ball)).toEqual([]);
    const unrelated = new BallPigment(mask, yellow, [green]);
    expect(unrelated.find(ball, () => 4, {x: 40.5, y: 32.5}, new Uint8Array(mask.length))).toEqual(
      [],
    );
  });

  it('uses green-tinted edges only to support an existing motion streak', () => {
    const detector = new BallPigment(mask, yellow);
    const blurred = image({r: 134, g: 160, b: 75});
    find(detector, image(green));
    expect(find(detector, blurred)).toEqual([]);
    expect(detector.movingPixels).toBe(0);
    find(detector, image(green));
    for (let x = 38; x < 43; x++) blurred.data.set([144, 160, 79, 255], 4 * (32 * width + x));
    expect(find(detector, blurred)).toEqual([]);
    expect(detector.movingPixels).toBeGreaterThan(30);
    expect(find(detector, blurred)).toEqual([]);
    expect(detector.movingPixels).toBe(0);
  });

  it('rejects a view of the stands even if its brightness is similar', () => {
    expect(sameSurface({r: 112, g: 165, b: 125}, green)).toBe(true);
    expect(sameSurface({r: 128, g: 128, b: 128}, green)).toBe(false);
  });

  it('requires outward travel beyond the end wall, not just a flash behind the goal', () => {
    const last = {x: 22, y: TABLE.width / 2};
    const project = ({x, y}: Point) => ({x: 40 + (y - last.y) / 5, y: 58 + x / 5});
    const rail = new OverRail(image(green), TABLE, last, project, red);
    expect(rail.escaped(image(red, 40, 53))).toBe(false);
    expect(rail.escaped(image(red, 40, 37))).toBe(false);
    expect(rail.escaped(image(red, 40, 37))).toBe(false);
    expect(rail.escaped(image(red, 40, 23))).toBe(true);
  });
});
