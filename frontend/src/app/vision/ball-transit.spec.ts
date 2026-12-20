import {describe, expect, it} from 'vitest';
import {BallTransit} from './ball-transit';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';

describe('motion blur during a release', () => {
  const start = {x: 560, y: 310};
  it.each([-1, 1])('confirms the first streak in direction %d and stops on loss', (sign) => {
    const transit = new BallTransit(table);
    const step = (i: number) => ({x: start.x + sign * i * 75, y: start.y + i * 6});
    transit.observe(start, 0);
    expect(transit.estimate([step(1)], 0.02)).toBeNull();
    expect(transit.departure).toBeUndefined();
    // The old pin estimate can persist until take-off is confirmed.
    transit.observe(start, 0.02);
    expect(transit.estimate([{x: 850, y: 500}, step(2)], 0.04)).toEqual(step(2));
    expect(transit.departure).toEqual({t: 0.02, p: step(1)});
    expect(transit.estimate([step(3), start], 0.06)).toEqual(step(3));
    expect(transit.departure).toBeUndefined();
    expect(transit.estimate([], 0.08)).toBeNull();
    expect(transit.estimate([step(5)], 0.1)).toEqual(step(5));
    expect(transit.estimate([step(6)], 0.18)).toBeNull();
    expect(transit.estimate([step(7)], 0.2)).toBeNull();
  });

  it('allows one fully obscured frame in an otherwise consistent movement', () => {
    const transit = new BallTransit(table);
    transit.observe(start, 1);
    const first = {x: 620, y: 310};
    const third = {x: 740, y: 310};
    expect(transit.estimate([first], 1.02)).toBeNull();
    expect(transit.estimate([], 1.04)).toBeNull();
    expect(transit.estimate([third], 1.06)).toEqual(third);
    expect(transit.departure).toEqual({t: 1.02, p: first});
  });

  it('rejects adjacent flashes with incompatible directions of travel', () => {
    const transit = new BallTransit(table);
    transit.observe(start, 1);
    expect(transit.estimate([{x: 650, y: 214}], 1.02)).toBeNull();
    expect(transit.estimate([{x: 730, y: 210}], 1.04)).toBeNull();
    expect(transit.departure).toBeUndefined();
  });

  it('does not combine unrelated reflections or a moving row into a shot', () => {
    const transit = new BallTransit(table);
    transit.observe(start, 1);
    expect(transit.estimate([{x: 620, y: 310}], 1.02)).toBeNull();
    expect(transit.estimate([{x: 610, y: 320}], 1.04)).toBeNull();
    expect(transit.estimate([{x: 740, y: 310}], 1.06)).toBeNull();
    transit.reset();
    transit.observe(start, 2);
    expect(transit.estimate([{x: 560, y: 380}], 2.02)).toBeNull();
    expect(transit.estimate([{x: 560, y: 450}], 2.04)).toBeNull();
    expect(transit.estimate([{x: 630, y: 310}], 2.2)).toBeNull();
    expect(transit.estimate([{x: 700, y: 310}], 2.22)).toBeNull();
  });
});
