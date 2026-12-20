import {describe, expect, it} from 'vitest';
import {TABLE} from './active-table';
import {DefenceMotion, movement} from './defence-motion';
import type {FrameResult} from './frame-analyzer';

describe('defensive patterns', () => {
  it('only reports a regular interval after several alternating extrema', () => {
    const samples = [0, 42, 2, 40, 0, 45, 3].map((y, i) => ({time: i * 0.2, y, feet: [y]}));
    expect(movement(samples, 22)).toEqual({range: 45, reversals: 5, interval: 0.2});
    expect(movement(samples.slice(0, 5), 22).interval).toBeUndefined();
    samples[3]!.time = 0.48;
    expect(movement(samples, 22).interval).toBeUndefined();
    expect(movement(samples, 50).reversals).toBe(0);
  });
  it('checks the projected line at release and never uses unseen feet or future positions', () => {
    const motion = new DefenceMotion(),
      rod = TABLE.rods[0]!;
    const event = {
      time: 1,
      kind: 'shot' as const,
      rod: TABLE.rods[2]!,
      bank: false,
      speedKmh: 18,
      from: {x: 310, y: 350},
      to: {x: 70, y: 350},
    };
    const observe = (time: number, y: number, seen = true) =>
      motion.observe({time, rods: [{rod, figures: [y], seen: [seen]}]} as FrameResult, 'away');
    for (let i = 0; i < 11; i++) observe(i / 10, 350);
    observe(1.1, 430);
    expect(motion.describe(TABLE, event)).toMatchObject([
      {role: 'goalie', coversLine: true, reversals: 0},
    ]);
    observe(1.3, 350, false);
    expect(motion.describe(TABLE, {...event, time: 1.3})).toEqual([]);
    motion.clear();
    expect(motion.describe(TABLE, event)).toEqual([]);
  });
});
