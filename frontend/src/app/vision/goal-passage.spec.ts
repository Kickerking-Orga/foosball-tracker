import {describe, expect, it} from 'vitest';
import {TABLE} from './active-table';
import {GoalPassage} from './goal-passage';
import type {Point} from './geometry';

describe('slow ball crossing a visible goal line', () => {
  const width = 64,
    height = 16;
  const last = {x: 40, y: TABLE.width / 2};
  const project = ({x, y}: Point) => ({x: (y - last.y) / 3 + width / 2, y: 8 + x / 3});

  function image(radius: number) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = Math.abs(x - width / 2) < radius ? 203 : 35;
        data.set([value, value, value, 255], (x + y * width) * 4);
      }
    }
    return {width, height, data};
  }

  it('requires a new ball-sized patch in several frames and its subsequent disappearance', () => {
    const empty = image(0),
      ball = image(6);
    const line = new GoalPassage(empty, TABLE, last, project, 'away');
    line.observe(ball, 1);
    line.observe(ball, 1.02);
    expect(line.confirmed).toBe(false);
    line.observe(empty, 1.04);
    expect(line.confirmed).toBe(true);
  });

  it('rejects static reflections, a narrow glint, an isolated flash and a paused frame', () => {
    for (const [before, radius, dt] of [
      [6, 6, 0.02],
      [0, 2, 0.02],
      [0, 6, 0],
    ]) {
      const line = new GoalPassage(image(before), TABLE, last, project, 'away');
      line.observe(image(radius), 1);
      line.observe(image(radius), 1 + dt);
      line.observe(image(0), 1.05);
      line.observe(image(6), 1.1);
      line.observe(image(0), 1.15);
      expect(line.confirmed).toBe(false);
    }
  });
});
