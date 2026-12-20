import {describe, expect, it} from 'vitest';
import {TABLE} from './active-table';
import {BallPigment} from './ball-pigment';
import {ExposureShot} from './exposure-shot';
import type {Point} from './geometry';

const width = 320,
  height = 180;
function field() {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([108, 107, 55, 255], 4 * i);
  return {data, width, height};
}
const project = ({x, y}: Point) => ({x: 10 + x / 4, y: 5 + y / 4});

describe('warm indoor lighting', () => {
  it('ignores a narrow bright stripe but keeps a shaded edge next to a dark figure', () => {
    const mask = new Uint8Array(width * height).fill(1);
    const detector = new BallPigment(mask);
    const frame = field();
    const run = () => detector.find(frame, () => 3.5, null, new Uint8Array(mask.length));
    for (let i = 0; i < height; i++)
      for (let j = 40; j < 42; j++) frame.data.set([245, 220, 150, 255], 4 * (i * width + j));
    for (let k = 0; k < 8; k++) expect(run()).toEqual([]);
    expect(detector.warmPitch).toBe(true);
    for (let i = 73; i < 88; i++)
      for (let j = 116; j <= 124; j++) {
        const rim = i >= 79 && i <= 81 && j >= 118 && j <= 122;
        frame.data.set(
          rim ? [206, 182, 127, 255] : i < 81 ? [46, 43, 22, 255] : [108, 107, 55, 255],
          4 * (i * width + j),
        );
      }
    run();
    run();
    const p = run()?.[0];
    expect(Math.abs(p!.x - 120)).toBeLessThan(3);
    expect(Math.abs(p!.y - 80)).toBeLessThan(3);
  });
  it.each([-1, 1])(
    'confirms one narrow exposure towards the %i end only after it fades',
    (sign) => {
      const scan = new ExposureShot(TABLE, project);
      const rod = TABLE.rods[sign === 1 ? 5 : 2]!;
      const start = {x: rod.x, y: TABLE.width / 2};
      const clear = field(),
        streak = field();
      const target = sign === 1 ? TABLE.length : 0;
      for (let i = 0; i < width; i++)
        for (let j = 0; j < height; j++) {
          const depth = (target - 4 * (i - 10)) * sign;
          if (depth < 70 || depth > 270 || Math.abs(j - project(start).y) > 3) continue;
          streak.data.set([149, 143, 92, 255], 4 * (j * width + i));
        }
      expect(scan.observe(clear, start, 0, 0.04)).toBeNull();
      expect(scan.observe(streak, null, 0.04, 0.04)).toBeNull();
      const shot = scan.observe(clear, null, 0.08, 0.04);
      expect(shot?.rod).toBe(rod);
      expect(Math.sign(shot!.to.x - shot!.from.x)).toBe(sign);
      for (const interrupt of ['same', 'return', 'cut']) {
        scan.reset();
        scan.observe(clear, start, 0, 0.04);
        scan.observe(streak, null, 0.04, 0.04);
        if (interrupt === 'cut') scan.reset();
        expect(
          scan.observe(
            interrupt === 'same' ? streak : clear,
            interrupt === 'return' ? start : null,
            0.08,
            0.04,
          ),
        ).toBeNull();
      }
    },
  );
  it('rejects a broad exposure flash', () => {
    const scan = new ExposureShot(TABLE, project);
    const clear = field(),
      flash = field();
    flash.data.fill(220);
    scan.observe(clear, {x: TABLE.rods[5]!.x, y: TABLE.width / 2}, 0, 0.04);
    scan.observe(flash, null, 0.04, 0.04);
    expect(scan.observe(clear, null, 0.08, 0.04)).toBeNull();
  });

  it('requires two separate aligned pulses in order when the release is hidden', () => {
    const clear = field();
    const stripe = (depth: number, row: number) => {
      const frame = field();
      const center = project({x: depth, y: row});
      for (let x = center.x - 7; x <= center.x + 7; x++)
        for (let y = center.y - 2; y <= center.y + 2; y++)
          frame.data.set([154, 148, 97, 255], 4 * (y * width + x));
      return frame;
    };
    const run = (first: typeof clear, last: typeof clear) => {
      const scan = new ExposureShot(TABLE, project);
      scan.observe(clear, null, 0, 0.04);
      scan.observe(first, null, 0.04, 0.04);
      expect(scan.observe(last, null, 0.08, 0.04)).toBeNull();
      return scan.observe(clear, null, 0.12, 0.04);
    };
    const start = stripe(212, 340),
      arrival = stripe(36, 340);
    expect(run(start, arrival)).toMatchObject({kind: 'shot', rod: null});
    expect(run(arrival, start)).toBeNull();
    expect(run(start, stripe(36, 412))).toBeNull();
    expect(run(clear, arrival)).toBeNull();
  });
});
