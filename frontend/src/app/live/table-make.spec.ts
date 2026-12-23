import { describe, expect, it } from 'vitest';
import type { FrameData } from '../vision/color';
import { rateMake, suggestMake } from './table-make';

type Colours = Record<'floor' | 'wall' | 'end' | 'corner' | 'field' | 'home' | 'away', number[]>;

/** A table seen from above in plain colours: a few white lines, eight rods with figures. */
function picture(colours: Colours) {
  const [width, height] = [480, 270];
  const frame: FrameData = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  // Five pixels per cell of the straightened table.
  const [x0, x1, y0, y1] = [100, 380, 50, 220];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [u, v] = [x - x0, y - y0];
      const along = u >= 0 && x < x1;
      const across = v >= 0 && y < y1;
      const near = Math.min(v, y1 - 1 - y);
      const team = [0, 0, 1, 0, 1, 0, 1, 1][Math.floor(u / 35)] ? colours.away : colours.home;
      let colour = near < -10 ? colours.floor : near < 0 ? colours.wall : colours.end;
      if (along && across) {
        colour = colours.field;
        if (u % 70 < 3) colour = [235, 235, 230];
        if (u % 35 > 14 && u % 35 < 22 && v % 40 > 12 && v % 40 < 26) colour = team;
        if (near < 25 && Math.min(u, x1 - 1 - x) < 25) colour = colours.corner;
      }
      frame.data.set([...colour, 255], (y * width + x) * 4);
    }
  const at = (x: number, y: number) => ({ x: x / width, y: y / height });
  return { frame, corners: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)] };
}

// Mean colours of these makes in the recordings the weights were learned from.
const bonzini = picture({
  floor: [138, 72, 80],
  wall: [194, 130, 93],
  end: [168, 139, 119],
  corner: [151, 168, 145],
  field: [106, 157, 129],
  home: [170, 55, 55],
  away: [45, 70, 125],
});
const leonhart = picture({
  floor: [49, 51, 84],
  wall: [112, 109, 104],
  end: [116, 113, 110],
  corner: [111, 120, 113],
  field: [117, 136, 120],
  home: [30, 30, 32],
  away: [130, 165, 95],
});
const eight = <T>(value: T) => Array<T>(8).fill(value);

describe('make of the table', () => {
  it('tells makes apart by the colours of the straightened table', () => {
    for (const [make, { frame, corners }] of Object.entries({ bonzini, leonhart }))
      expect(suggestMake(eight(rateMake(frame, corners)!))).toBe(make);
  });

  it('does not depend on which side is home', () => {
    const { frame, corners } = bonzini;
    const swapped = rateMake(frame, [...corners.slice(2), ...corners.slice(0, 2)])!;
    rateMake(frame, corners)!.forEach((share, i) => expect(swapped[i]).toBeCloseTo(share, 3));
  });

  it('waits for several pictures and stays open for doubts and other makes', () => {
    const sure = [0, 0, 1, 0, 0];
    expect(suggestMake(eight(sure).slice(1))).toBeNull();
    // A title in between does not change the answer.
    expect(suggestMake([...eight(sure), [1, 0, 0, 0, 0]])).toBe('leonhart');
    expect(suggestMake(eight([0.4, 0.2, 0.3, 0.1, 0]))).toBeNull();
    expect(suggestMake(eight([0, 0, 0.1, 0, 0.9]))).toBeNull();
  });

  it('leaves unusable corners alone', () => {
    const { frame, corners } = bonzini;
    expect(rateMake(frame, corners.slice(1))).toBeNull();
    expect(rateMake(frame, Array(4).fill({ x: 0, y: 0 }))).toBeNull();
  });
});
