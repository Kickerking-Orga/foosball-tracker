import {describe, expect, it} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {TORNADO} from '../vision/active-table';
import {stepBall} from './simulator-physics';

const zero = table.rods.map(() => 0);
const down = table.rods.map(() => false);
const midfield = table.rods[3]!;

describe('simulator physics', () => {
  it('leaves a Tornado corner flat and blocks shots with each of the three keepers', () => {
    const rest = {x: 24, y: 24, vx: 0, vy: 0};
    stepBall(TORNADO, rest, 0.1, zero, zero, down);
    expect(rest).toEqual({x: 24, y: 24, vx: 0, vy: 0});
    for (const y of TORNADO.rods[0]!.figures) {
      const ball = {x: 138, y, vx: -11000, vy: 0};
      stepBall(TORNADO, ball, 0.006, zero, zero, down);
      expect(ball.vx).toBeGreaterThan(0);
    }
  });

  it('lets a stationary ball accelerate down the corner ramp, also at high frame rates', () => {
    for (const hz of [30, 60, 120]) {
      const ball = {x: 24, y: 24, vx: 0, vy: 0};
      for (let i = 0; i < hz / 2; i++) {
        stepBall(table, ball, 1 / hz, zero, zero, down);
      }
      expect(ball.x).toBeGreaterThan(65);
      expect(ball.y).toBeCloseTo(ball.x);
    }
  });

  it('transfers lateral rod motion even when the foot crosses a whole ball in a frame', () => {
    const ball = {x: midfield.x, y: midfield.figures[2]!, vx: 0, vy: 0};
    const before = zero.slice();
    const after = zero.slice();
    before[3] = -58;
    after[3] = 58;
    stepBall(table, ball, 1 / 60, before, after, down);
    expect(ball.vy).toBeGreaterThan(0);
    expect(ball.y).toBeGreaterThan(midfield.figures[2]! + 58);
  });

  it('deflects a fast shot from a standing keeper but lets it pass under a raised one', () => {
    const shot = {x: 125, y: table.width / 2, vx: -25000, vy: 0};
    const saved = {...shot};
    const raised = down.slice();
    raised[0] = true;
    expect(stepBall(table, saved, 0.006, zero, zero, down)).toBeNull();
    expect(saved.vx).toBeGreaterThan(0);
    expect(stepBall(table, shot, 0.006, zero, zero, raised)).toBe('away');
  });

  it('separates a foot lowered directly over the ball', () => {
    const y = midfield.figures[2]!;
    const ball = {x: midfield.x, y, vx: 0, vy: 0};
    stepBall(table, ball, 1 / 60, zero, zero, down);
    const dx = Math.abs(ball.x - midfield.x) - table.figure.footDepth / 2;
    const dy = Math.abs(ball.y - y) - table.figure.footWidth / 2;
    expect(Math.max(dx, dy)).toBeCloseTo(table.ballDiameter / 2);
  });
});
