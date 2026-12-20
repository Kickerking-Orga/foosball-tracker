import {describe, expect, it} from 'vitest';
import {TABLE} from './active-table';
import {analysisImageQuality} from './color';
import {pitchColor, sameSurface, TableProjection} from './frame-analyzer';

describe('broadcast cuts', () => {
  it('smooths the downscaled picture when tungsten light tints the pitch', () => {
    expect(analysisImageQuality({r: 116, g: 121, b: 61})).toBe('medium');
    expect(analysisImageQuality({r: 74, g: 161, b: 92})).toBe('low');
    expect(analysisImageQuality()).toBe('low');
  });

  const field = {r: 100, g: 145, b: 100};
  const width = 400;
  const height = 220;
  const projection = new TableProjection(
    TABLE,
    {
      corners: [
        {x: 0, y: 0},
        {x: 1, y: 0},
        {x: 1, y: 1},
        {x: 0, y: 1},
      ],
    },
    width,
    height,
  );
  function patches(visible: number, mix = false) {
    const data = new Uint8ClampedArray(width * height * 4).fill(125);
    // Alternate illuminated and shadowed patches. Their independent channel
    // medians fall on the grey occluder between them.
    let n = 0;
    for (const [i, rod] of TABLE.rods.slice(0, -1).entries()) {
      const x = rod.x + 0.4 * (TABLE.rods[i + 1]!.x - rod.x);
      for (let y = 80; y < TABLE.width && n < visible; y += 130, n++) {
        const point = projection.toImage({x, y});
        const change = n % 2 ? 40 : -40;
        const rgb = mix
          ? [
              [100, 200, 40],
              [45, 145, 200],
              [200, 100, 100],
            ][n % 3]!
          : [field.r + change, field.g + change, field.b + change];
        for (let j = -1; j <= 1; j++)
          for (let k = -1; k <= 1; k++)
            data.set(rgb, ((Math.round(point.y) + j) * width + Math.round(point.x) + k) * 4);
      }
    }
    return {width, height, data};
  }
  it('keeps a partially covered table, rejecting a cut with only a few matching patches', () => {
    expect(sameSurface(pitchColor(patches(18), TABLE, projection)!, field)).toBe(false);
    expect(sameSurface(pitchColor(patches(18), TABLE, projection, field)!, field)).toBe(true);
    expect(pitchColor(patches(6), TABLE, projection, field)).toBeNull();
  });
  it('rejects a median assembled from channels of unrelated colours during a cut', () => {
    const mixed = patches(35, true);
    expect(pitchColor(mixed, TABLE, projection)).toEqual(field);
    expect(pitchColor(mixed, TABLE, projection, field)).toBeNull();
  });
});
