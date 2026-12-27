import {describe, expect, it} from 'vitest';
import {BallDetector, DEFAULT_BALL_OPTIONS} from './ball-detector';
import type {FrameData} from './color';

describe('white balls on a bright pitch', () => {
  const width = 64;
  const height = 48;
  const field = new Uint8Array(width * height).fill(1);
  function frame(value: (x: number, y: number) => number): FrameData {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < field.length; i++) {
      const v = value((i % width) - 32, Math.floor(i / width) - 24);
      data.set([v, v < 170 ? v + 12 : v, v, 255], i * 4);
    }
    return {width, height, data};
  }

  it('locates an initial cap at a rod and a painted line only after repeated observations', () => {
    for (const rotate of [true, false]) {
      const axes = (x: number, y: number) => (rotate ? ([y, x] as const) : ([x, y] as const));
      const depth = (i: number) => axes((i % width) - 32, Math.floor(i / width) - 24)[1];
      const mask = field.map((_, i) => (depth(i) >= 1 && depth(i) <= 7 ? 0 : 1));
      const paint = field.map((_, i) => (Math.abs(depth(i) + 2) <= 3 ? 1 : 0));
      const detector = new BallDetector(width, height, mask, undefined, paint);
      const view = (withBall: boolean) =>
        frame((x, y) => {
          const [u, v] = axes(x, y);
          if (v >= 3 && v <= 5) return 203;
          if (withBall && u * u + (v - 1.5) ** 2 <= 15) return 235;
          return v === -3 ? 235 : 85;
        });
      const read = (ball: boolean) => detector.detectCandidates(view(ball), () => 4, null);
      for (let i = 0; i < 6; i++) expect(read(true)).toEqual([]);
      expect(detector.restingEdge).toBeNull();
      expect(read(true)).toEqual([]);
      expect(detector.restingEdge).toBeTruthy();
      read(false);
      expect(detector.restingEdge).toBeNull();
      detector.reset();
      for (let i = 0; i < 12; i++) read(false);
      expect(detector.restingEdge).toBeNull();
    }
  });

  it('distinguishes an exposed patch of light turf from a rolling ball', () => {
    const detector = new BallDetector(width, height, field);
    const shadow = frame((x, y) => (Math.hypot(x, y) <= 4 ? 55 : 138));
    for (let i = 0; i < 6; i++) detector.detect(shadow, () => 4, null, 20);
    const turf = frame((x, y) => (Math.hypot(x, y) <= 4 ? 155 : 138));
    expect(detector.detect(turf, () => 4, null, 20)).toBeNull();
    const ball = frame((x, y) => (Math.hypot(x, y) <= 4 ? 230 : 138));
    expect(detector.detect(ball, () => 4, null, 20)?.x).toBeCloseTo(32.5);
  });

  it('does not lock on to a small white spot when a figure uncovers it', () => {
    const marks = field.map((_, i) => (Math.abs((i % width) - 32) <= 1 ? 2 : 0));
    const detector = new BallDetector(width, height, field, undefined, marks);
    const hidden = frame(() => 112);
    for (let i = 0; i < 6; i++) detector.detect(hidden, () => 4, null, 20);
    const print = frame((x, y) => (Math.hypot(x, y) <= 2.6 ? 223 : 136));
    expect(detector.detect(print, () => 4, null, 20)).toBeNull();
    const ball = frame((x, y) => (Math.hypot(x, y) <= 4 ? 235 : 136));
    expect(detector.detect(ball, () => 4, null, 20)?.x).toBeCloseTo(32.5);
  });

  it('allows the dimmer rim of a large motion-blurred shot only during tracking', () => {
    const detector = new BallDetector(width, height, field);
    const turf = frame(() => 112);
    const blurred = frame((x, y) => ((x / 4) ** 2 + (y / 6) ** 2 <= 1 ? 161 : 112));
    for (let i = 0; i < 6; i++) detector.detect(turf, () => 4, null, 20);
    expect(detector.detect(blurred, () => 4, null, 20)).toBeNull();
    detector.detect(turf, () => 4, null, 20);
    expect(detector.detect(blurred, () => 4, {x: 32, y: 30}, 20)?.x).toBeCloseTo(32.5);
  });

  it('distinguishes an offset line junction from a ball covering it', () => {
    // Both arms of the painted T are a pixel away from the calibration.
    const marks = field.map((_, i) => (i % width === 34 || Math.floor(i / width) === 26 ? 1 : 0));
    const detector = new BallDetector(width, height, field, undefined, marks);
    const turf = frame(() => 125);
    const junction = (x: number, y: number) =>
      Math.abs(y) <= 1 || (Math.abs(x) <= 1 && y > 0) ? 231 : 125;
    for (let i = 0; i < 6; i++) detector.detect(turf, () => 3.4, null, 20);
    const paint = frame(junction);
    expect(detector.detect(paint, () => 3.4, null, 20)).toBeNull();
    const ball = frame((x, y) => (Math.hypot(x, y) <= 3.5 ? 239 : junction(x, y)));
    expect(detector.detect(ball, () => 3.4, null, 20)).not.toBeNull();
  });

  it('only shows a repeated white crescent beside a team colour as an estimate', () => {
    const green = {r: 116, g: 177, b: 84};
    const detector = new BallDetector(width, height, field, undefined, undefined, [green]);
    const turf = frame(() => 122);
    const hidden = frame((x, y) => (x < -1 && Math.hypot(x, y) <= 4 ? 235 : 122));
    for (let y = -6; y <= 6; y++)
      for (let x = -1; x <= 2; x++)
        hidden.data.set([green.r, green.g, green.b, 255], 4 * ((y + 24) * width + x + 32));
    const read = (image: FrameData) => detector.detectCandidates(image, () => 4, null);
    for (let i = 0; i < 6; i++) read(turf);
    expect(read(hidden)).toEqual([]);
    expect(detector.partial).toBeNull();
    expect(read(hidden)).toEqual([]);
    expect(Math.hypot(detector.partial!.x - 32, detector.partial!.y - 24)).toBeLessThan(3);
    read(turf);
    expect(detector.partial).toBeNull();
    read(hidden);
    expect(detector.partial).toBeNull();
    detector.reset();
    expect(detector.partial).toBeNull();
  });

  it('does not take turf under a lamp for balls', () => {
    // Shafts and shadows cut the reflection into pieces the size of a ball.
    const glare = (x: number, y: number): number =>
      x % 9 && y % 9 ? Math.min(178, 174 + 2 * x) : 90;
    const read = (value: typeof glare) => {
      const detector = new BallDetector(width, height, field);
      for (let i = 0; i < 6; i++) detector.detect(frame(value), () => 4, null, 20);
      return detector.detect(frame(value), () => 4, null, 20);
    };
    expect(read(glare)).toBeNull();
    // A figure in the light moves away, and the turf below it appears.
    const detector = new BallDetector(width, height, field);
    const figure = frame((x, y) => (Math.hypot(x - 14, y - 4) <= 4 ? 40 : glare(x, y)));
    for (let i = 0; i < 6; i++) detector.detect(figure, () => 4, null, 20);
    expect(detector.detect(frame(glare), () => 4, null, 20)).toBeNull();
    const ball = read((x, y) => (Math.hypot(x - 4, y - 4) <= 4 ? 240 : glare(x, y)));
    expect(ball?.x).toBeCloseTo(36.5, 0);
    expect(ball?.y).toBeCloseTo(28.5, 0);
  });

  it('does not take a printed spot in the light between shadows for a ball', () => {
    const marks = field.map((_, i) =>
      Math.hypot((i % width) - 32, Math.floor(i / width) - 24) <= 3 ? 2 : 0,
    );
    const shadow = (x: number, y: number) =>
      Math.abs(x) < 8 && (y < -4 || Math.abs(x) > 4);
    const read = (radius: number, turf: number) => {
      const detector = new BallDetector(width, height, field, undefined, marks);
      const view = frame((x, y) =>
        Math.hypot(x, y) <= radius ? 222 : Math.abs(y) < 8 && shadow(x, y) ? 40 : turf,
      );
      for (let i = 0; i < 6; i++) detector.detect(view, () => 4, null, 20);
      return detector.detect(view, () => 4, null, 20);
    };
    expect(read(1.5, 172)).toBeNull();
    expect(read(4, 110)?.x).toBeCloseTo(32.5);
  });

  it('finds a ball between a figure and a line on ordinary turf of unknown colour', () => {
    const marks = field.map((_, i) => (i % width === 35 ? 1 : 0));
    const detector = new BallDetector(width, height, field, undefined, marks);
    const view = frame((x, y) =>
      x < 0 && Math.abs(y) < 8 ? 40 : x === 3 ? 230 : Math.hypot(x, y) <= 4 ? 185 : 100,
    );
    for (let i = 0; i < 6; i++) detector.detect(view, () => 4, null, 20);
    expect(detector.detect(view, () => 4, null, 20)).not.toBeNull();
  });

  it('finds the shaded ball in a dark picture', () => {
    const turf = 62;
    const options = {...DEFAULT_BALL_OPTIONS, surfaceColor: {r: turf, g: turf, b: turf}};
    const detector = new BallDetector(width, height, field, options);
    const view = frame((x, y) => (Math.hypot(x, y) <= 4 ? 180 - 18 * Math.hypot(x, y) : turf));
    for (let i = 0; i < 6; i++) detector.detect(view, () => 4, null, 20);
    expect(detector.detect(view, () => 4, null, 20)?.x).toBeCloseTo(32.5, 0);
  });
});
