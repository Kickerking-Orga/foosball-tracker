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

  it('learns another colour once the first turned out to be a figure', () => {
    const detector = new BallPigment(mask);
    for (let i = 0; i < 3; i++) find(detector, image(gold));
    expect(detector.detectedColor).toEqual(gold);
    detector.rejectColor();
    for (let i = 0; i < 5; i++) expect(find(detector, image(gold))).toBeNull();
    for (let i = 0; i < 3; i++) find(detector, image(red));
    expect(detector.detectedColor).toEqual(red);

    const chosen = new BallPigment(mask, yellow);
    chosen.rejectColor();
    expect(find(chosen, image(yellow))).toHaveLength(1);
  });

  it('does not take a fingertip for an unknown red ball', () => {
    const detector = new BallPigment(mask, undefined, [gold]);
    const hand = image(red);
    for (let y = 26; y <= 38; y++)
      for (let x = 0; x < 40; x++)
        if (Math.hypot(x - 40, y - 32) > 4) hand.data.set([172, 137, 116], 4 * (width * y + x));
    for (let i = 0; i < 6; i++) expect(find(detector, hand)).toBeNull();
    for (let i = 0; i < 2; i++) find(detector, image(red));
    expect(find(detector, image(red))).toHaveLength(1);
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

  it('does not start a track on a round red emblem beside the calibrated ball colour', () => {
    // Emblem in the centre circle of the simulated Tornado and its ball, as rendered.
    const ball = {r: 224, g: 117, b: 84};
    const emblem = image({r: 184, g: 72, b: 61});
    expect(find(new BallPigment(mask, ball), emblem)).toEqual([]);
    // The part left visible beside a shaft has a pale rim.
    for (let y = 26; y <= 38; y++)
      for (let x = 34; x <= 38; x++) emblem.data.set([192, 142, 132], 4 * (width * y + x));
    expect(find(new BallPigment(mask, ball), emblem)).toEqual([]);
    // The same ball in shade loses saturation as well.
    expect(find(new BallPigment(mask, ball), image({r: 150, g: 78, b: 56}))).toHaveLength(1);
  });

  it('does not start a track on a narrow strip of red print', () => {
    const ball = {r: 224, g: 117, b: 84};
    // Beside a shaft only a few pixels of the emblem are left, most of them blurred.
    const strip = image(green);
    for (let y = 29; y <= 35; y++)
      for (let x = 38; x <= 40; x++)
        strip.data.set(x === 39 ? [184, 72, 61] : [205, 112, 84], 4 * (width * y + x));
    expect(find(new BallPigment(mask, ball, [], mask), strip)).toEqual([]);
    // A shaded ball below a shaft has as much of that colour, but lies where nothing is printed.
    expect(find(new BallPigment(mask, ball), strip)).toHaveLength(1);
  });

  it('shows a calibrated ball that rests below a shaft without treating it as measured', () => {
    // Shaft of 4 px across the ball; the mask has a margin on either side.
    const shaft = mask.map((_, i) => (Math.abs(Math.floor(i / width) - 33) <= 3 ? 0 : 1));
    const covered = (frame: FrameData) => {
      for (let y = 32; y <= 35; y++)
        for (let x = 0; x < width; x++) frame.data.set([205, 210, 212], 4 * (width * y + x));
      return frame;
    };
    const read = (frame: FrameData, field = shaft) => {
      const detector = new BallPigment(field, red, [gold]);
      return [find(detector, frame), detector.split(frame, () => 4)] as const;
    };
    const [measured, resting] = read(covered(image(red)));
    expect(measured).toEqual([]);
    expect(resting!.x).toBeCloseTo(40.5, 0);
    expect(Math.abs(resting!.y - 32.5)).toBeLessThan(2);
    expect(read(covered(image(green)))[1]).toBeNull();
    // The leg of a figure may cover some more of the ball, but open field must not.
    const low = mask.map((_, i) => (Math.abs(Math.floor(i / width) - 35) <= 3 ? 0 : 1));
    const behind = (leg: Rgb) => {
      const frame = image(red);
      for (let y = 33; y <= 37; y++)
        for (let x = 0; x < width; x++) frame.data.set([205, 210, 212], 4 * (width * y + x));
      for (let y = 29; y < 60; y++)
        for (let x = 37; x <= 40; x++) frame.data.set([leg.r, leg.g, leg.b], 4 * (width * y + x));
      return read(frame, low)[1];
    };
    expect(behind(gold)).toEqual({x: 40.5, y: 32.5});
    expect(behind(green)).toBeNull();
    // A red foot is longer than the ball, and beyond the wall there is no field.
    const foot = image(red);
    for (let y = 22; y <= 40; y++)
      for (let x = 37; x <= 43; x++) foot.data.set([red.r, red.g, red.b], 4 * (width * y + x));
    expect(read(covered(foot))[1]).toBeNull();
    const wall = mask.map((_, i) => (Math.floor(i / width) < 30 ? 1 : 0));
    expect(read(covered(image(red)), wall)[1]).toBeNull();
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

  it('keeps a strong yellow ball apart from cream legs and the wooden rim', () => {
    const strong = {r: 226, g: 190, b: 62};
    const cream = {r: 226, g: 205, b: 140};
    const paint = (frame: FrameData, {r, g, b}: Rgb, covers: (x: number, y: number) => boolean) => {
      for (let i = 0; i < width * height; i++)
        if (covers(i % width, Math.floor(i / width))) frame.data.set([r, g, b], 4 * i);
      return frame;
    };
    const leg = (x: number, y: number) => Math.hypot(x - 60, y - 40) <= 4;
    for (const reference of [undefined, {r: 255, g: 220, b: 60}]) {
      const detector = new BallPigment(mask, reference, [{r: 170, g: 60, b: 50}]);
      for (let i = 0; i < 5; i++) find(detector, paint(image(strong, 20), cream, leg));
      expect(find(detector, paint(image(strong, 20), cream, leg))?.[0]?.x).toBeCloseTo(20.5);
      // Without the ball in sight the leg is no replacement for it, however long that takes.
      for (let i = 0; i < 60; i++)
        expect(find(detector, paint(image(green), cream, leg))).toEqual([]);
      const rim = paint(image(green), strong, (_, y) => y >= 30 && y <= 32);
      find(detector, rim);
      expect(find(detector, rim)).toEqual([]);
    }
  });

  it('shows the few pixels of a yellow ball that a shaft leaves over', () => {
    const shaft = mask.map((_, i) => (Math.abs(Math.floor(i / width) - 32) <= 4 ? 0 : 1));
    const covered = (x: number, color: Rgb) => {
      const frame = image(color, x);
      for (let y = 28; y <= 35; y++)
        for (let u = 0; u < width; u++) frame.data.set([205, 210, 212], 4 * (width * y + u));
      frame.data.set([color.r, color.g, color.b], 4 * (width * 35 + x - 1));
      frame.data.set([color.r, color.g, color.b], 4 * (width * 35 + x));
      return frame;
    };
    const ball = {r: 226, g: 190, b: 62};
    const detector = new BallPigment(shaft, ball);
    find(detector, image(ball, 40, 50));
    const rest = covered(40, ball);
    expect(find(detector, rest)).toEqual([]);
    const spot = detector.split(rest, () => 4)!;
    expect(Math.hypot(spot.x - 40, spot.y - 36)).toBeLessThan(1.5);
    const wood = covered(40, {r: 190, g: 150, b: 105});
    find(detector, wood);
    expect(detector.split(wood, () => 4)).toBeNull();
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
