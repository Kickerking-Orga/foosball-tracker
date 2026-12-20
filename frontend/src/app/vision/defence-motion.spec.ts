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

describe('defence at fixed instants before release', () => {
  const shot = {
    time: 2,
    kind: 'shot' as const,
    rod: TABLE.rods[2]!,
    bank: false,
    speedKmh: 18,
    from: {x: 310, y: 350},
    to: {x: 70, y: 350},
  };

  function frame(time: number, y: number, complete = true, raised = false) {
    return {
      time,
      rods: [
        {rod: TABLE.rods[0], figures: [y], seen: [true], raised},
        {rod: TABLE.rods[1], figures: [y - 110, y + 122], seen: [true, complete]},
      ],
    } as FrameResult;
  }

  it('keeps projected coverage on a common time grid and ignores post-release frames', () => {
    const m = new DefenceMotion();
    for (let i = 0; i <= 63; i++) m.observe(frame(i / 30, i >= 54 && i <= 60 ? 407 : 350), 'away');
    const [keeper, defense] = m.describe(TABLE, shot);
    expect(keeper!.coverage).toBe('x'.repeat(18) + '...');
    expect(keeper!.coversLine).toBe(false);
    expect(keeper!.steps).toBe('.'.repeat(17) + '+..');
    expect(defense!.coverage).toBe('.'.repeat(21));
    expect(m.describe(TABLE, {...shot, bank: true}).every((p) => p.coverage === undefined)).toBe(
      true,
    );
    const deflected = {...shot, heading: {x: -120, y: 60}};
    expect(m.describe(TABLE, deflected).every((p) => p.coverage === undefined)).toBe(true);
  });

  it('does not call an obscured, raised or grazing foot a safe gap', () => {
    const m = new DefenceMotion();
    for (let i = 0; i <= 20; i++) m.observe(frame(i / 10, 378, false, i === 19), 'away');
    for (const p of m.describe(TABLE, shot)) {
      expect(p.coverage).toBe('?'.repeat(21));
      expect(p.coversLine).toBeUndefined();
    }
  });

  it('does not carry rhythm across a camera cut or a long stop', () => {
    const m = new DefenceMotion();
    for (let i = 0; i <= 20; i++) m.observe(frame(i / 10, i < 10 && i % 2 ? 300 : 350), 'away');
    const p = m.describe(TABLE, shot)[0]!;
    expect(p.reversals).toBeGreaterThan(4);
    expect(p.interval).toBeUndefined();
    m.observe({...frame(2, 350), outsideView: true}, 'away');
    m.observe(frame(2.05, 300), 'away');
    expect(m.describe(TABLE, {...shot, time: 2.05})).toEqual([]);
  });
});
