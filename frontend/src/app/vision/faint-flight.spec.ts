import {describe, expect, it} from 'vitest';
import {TABLE} from './active-table';
import type {Point} from './geometry';
import {GoalFlight} from './goal-flight';

describe('faint shots on a coloured pitch', () => {
  function run(sign: number, variant = 'shot') {
    const d = TABLE.ballDiameter;
    const at = (depth: number) => ({
      x: sign > 0 ? TABLE.length - depth * d : depth * d,
      y: TABLE.width / 2,
    });
    const project = ({x, y}: Point) => ({x: y / 4, y: x / 4});
    const frame = (region: 'clear' | 'middle' | 'end') => {
      const width = 180,
        height = 320;
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) data.set([164, 184, 158, 255], i);
      const mark = (depth: number) => {
        const {x, y} = project(at(depth));
        for (let r = -2; r <= 2; r++)
          for (let c = -2; c <= 2; c++) {
            const i = 4 * ((Math.round(y) + r) * width + Math.round(x) + c);
            data.set(variant === 'yellow' ? [205, 180, 120] : [176, 184, 158], i);
          }
      };
      if (region === 'middle' || (region === 'end' && variant === 'steady'))
        for (const depth of [4, 4.5, 5, 5.5]) mark(depth);
      if (region === 'end') for (const depth of [0.5, 1, 1.5]) mark(depth);
      return {data, width, height};
    };
    const flight = new GoalFlight(TABLE, project);
    flight.observe(at(10), [], 1, true);
    flight.observe(null, variant === 'no launch' ? [] : [at(9)], 1.016, true, frame('clear'));
    flight.observe(null, [], 1.032, true, frame(variant === 'flash' ? 'clear' : 'middle'));
    return flight.observe(null, [], variant === 'late' ? 1.3 : 1.048, true, frame('end'));
  }

  it.each([-1, 1])('confirms two faint, aligned patches moving in direction %i', (sign) => {
    const event = run(sign);
    expect(event?.rod?.team).toBe(sign === 1 ? 'home' : 'away');
    expect(event?.trail).toHaveLength(3);
  });
  it.each(['flash', 'yellow', 'late', 'steady', 'no launch'])('rejects %s', (variant) => {
    expect(run(1, variant)).toBeNull();
  });
});
