import {describe, expect, it} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {GARLANDO, TABLE, TORNADO} from '../vision/active-table';
import {RAISED_TILT} from '../vision/figure-detector';
import {stepBall} from './simulator-physics';

const zero = table.rods.map(() => 0);
const down = zero;
const midfield = table.rods[3]!;

describe('simulator physics', () => {
  it('lets a ball rest in the flat corners of a Leonhart or Tornado', () => {
    for (const profile of [TABLE, TORNADO]) {
      const rest = {x: 24, y: 24, vx: 0, vy: 0};
      stepBall(profile, rest, 0.1, zero, zero, down);
      expect(rest).toEqual({x: 24, y: 24, vx: 0, vy: 0});
    }
  });

  it('blocks shots with each of the three Tornado keepers', () => {
    for (const y of TORNADO.rods[0]!.figures) {
      const ball = {x: 138, y, vx: -11000, vy: 0};
      stepBall(TORNADO, ball, 0.006, zero, zero, down);
      expect(ball.vx).toBeGreaterThan(0);
    }
  });

  it('lets a ball accelerate down the corner ramp of a Garlando, also at high frame rates', () => {
    for (const hz of [30, 60, 120]) {
      const ball = {x: 24, y: 24, vx: 0, vy: 0};
      for (let i = 0; i < hz / 2; i++) {
        stepBall(GARLANDO, ball, 1 / hz, zero, zero, down);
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
    raised[0] = 1;
    expect(stepBall(table, saved, 0.006, zero, zero, down)).toBeNull();
    expect(saved.vx).toBeGreaterThan(0);
    expect(stepBall(table, shot, 0.006, zero, zero, raised)).toBe('away');
  });

  it.each([TABLE, GARLANDO, TORNADO])(
    'lets the ball pass below a foot on $name where the analysis calls it raised',
    (profile) => {
      const passes = (tilt: number) => {
        const rod = profile.rods[5]!;
        const ball = {x: rod.x - 90, y: rod.figures[0]!, vx: 4000, vy: 0};
        const tilts = zero.map((_, i) => (i === 5 ? tilt : 0));
        for (let i = 0; i < 6; i++) stepBall(profile, ball, 1 / 120, zero, zero, tilts);
        return ball.vx > 0;
      };
      for (const sign of [-1, 1]) {
        expect(passes(sign * (RAISED_TILT - 0.05))).toBe(false);
        expect(passes(sign * (RAISED_TILT + 0.05))).toBe(true);
      }
    },
  );

  it('separates a foot lowered directly over the ball', () => {
    const y = midfield.figures[2]!;
    const ball = {x: midfield.x, y, vx: 0, vy: 0};
    stepBall(table, ball, 1 / 60, zero, zero, down);
    const dx = Math.abs(ball.x - midfield.x) - table.figure.footDepth / 2;
    const dy = Math.abs(ball.y - y) - table.figure.footWidth / 2;
    expect(Math.max(dx, dy)).toBeCloseTo(table.ballDiameter / 2);
  });

  it('kicks a ball lying in the path of a turning foot', () => {
    const y = midfield.figures[2]!;
    // Lowering a raised home rod swings its feet towards the opponent.
    const raised = zero.slice();
    raised[3] = 1;
    const ball = {x: midfield.x - 45, y, vx: 0, vy: 0};
    let turns = raised;
    for (let i = 1; i <= 5; i++) {
      const next = zero.slice();
      next[3] = 1 - i / 5;
      expect(stepBall(table, ball, 1 / 60, zero, zero, next, turns)).toBeNull();
      turns = next;
    }
    expect(ball.vx).toBeGreaterThan(1000);
    expect(ball.x).toBeGreaterThan(midfield.x);
    // Once the feet are up the ball passes below without being touched.
    const passing = {x: midfield.x - 45, y, vx: 900, vy: 0};
    for (let i = 0; i < 10; i++) stepBall(table, passing, 1 / 60, zero, zero, raised);
    expect(passing.x).toBeGreaterThan(midfield.x + 60);
  });

  it('lets the ball out of the corner when the outer Tornado keeper comes down on it', () => {
    const r = TORNADO.ballDiameter / 2;
    const ball = {x: r, y: r, vx: 0, vy: 0};
    const offsets = zero.slice();
    offsets[0] = -TORNADO.rods[0]!.travel;
    const turn = (i: number) => [Math.max(0, 1 - i / 4.8), ...zero.slice(1)];
    for (let i = 0; i < 6; i++) {
      stepBall(TORNADO, ball, 1 / 60, offsets, offsets, turn(i + 1), turn(i));
      expect(ball.y).toBeGreaterThanOrEqual(r);
      expect(ball.x).toBeGreaterThanOrEqual(r);
    }
    expect(ball.vx).toBeGreaterThan(0);
  });

  it('never speeds the ball up at a motionless foot next to the wall', () => {
    const defence = TABLE.rods[1]!;
    const ball = {x: defence.x - 50, y: TABLE.ballDiameter / 2, vx: 55, vy: 0};
    const offsets = zero.slice();
    offsets[1] = -defence.travel;
    for (let i = 0; i < 90; i++) {
      stepBall(TABLE, ball, 1 / 60, offsets, offsets, zero);
      expect(Math.hypot(ball.vx, ball.vy)).toBeLessThanOrEqual(55);
    }
  });

  it('never pushes the ball into the cabinet, whatever the rods do', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const profile of [TABLE, GARLANDO, TORNADO]) {
      const r = profile.ballDiameter / 2;
      const goal = (profile.goalWidth - profile.ballDiameter) / 2;
      for (let run = 0; run < 300; run++) {
        const ball = {
          x: r + random() * (profile.length - 2 * r),
          y: r + random() * (profile.width - 2 * r),
          vx: (random() - 0.5) * 6000,
          vy: (random() - 0.5) * 6000,
        };
        const pose = () => ({
          offsets: profile.rods.map((rod) => (random() * 2 - 1) * rod.travel),
          turns: profile.rods.map(() => (random() < 0.5 ? 0 : random() * 2 - 1)),
        });
        let from = pose();
        let to = pose();
        for (let i = 1; i <= 40; i++) {
          if (i % 10 === 0) [from, to] = [to, pose()];
          const at = (key: 'offsets' | 'turns', t: number) =>
            from[key].map((v, k) => v + ((to[key][k]! - v) * t) / 10);
          const k = i % 10;
          const scored = stepBall(
            profile, ball, 1 / 60, at('offsets', k), at('offsets', k + 1), at('turns', k + 1), at('turns', k),
          );
          if (scored) break;
          expect(ball.y).toBeGreaterThanOrEqual(r - 1e-6);
          expect(ball.y).toBeLessThanOrEqual(profile.width - r + 1e-6);
          if (Math.abs(ball.y - profile.width / 2) > goal + r) {
            expect(ball.x).toBeGreaterThanOrEqual(r - 1e-6);
            expect(ball.x).toBeLessThanOrEqual(profile.length - r + 1e-6);
          }
        }
      }
    }
  });
});
