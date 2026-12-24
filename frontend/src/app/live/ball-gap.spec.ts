import { describe, expect, it } from 'vitest';
import { TABLE } from '../vision/active-table';
import { bridgeGap, fillGuesses, gapCut } from './ball-gap';
import type { Pose } from './goal-chapters';

/** 60 pictures per second of play, `null` where the ball is hidden. */
const film = (factor: number, xs: (number | null)[]): Pose[] =>
  xs.map((x, i) => ({
    time: (i * factor) / 60,
    ball: x === null ? null : { x, y: 300 },
    pin: false,
    rods: [],
  }));
const hidden = (count: number) => Array<null>(count).fill(null);

describe('ball hidden in a recording', () => {
  it.each([1, 4])('follows the direction on both sides at source factor %i', (factor) => {
    // Rolls on with 600 mm/s, is stopped out of sight and comes back at the same speed.
    const poses = film(factor, [300, 310, 320, 330, ...hidden(19), 330, 320, 310, 300]);
    for (let n = 1; n < poses.length; n++) {
      expect(bridgeGap(poses.slice(0, n), factor, TABLE)).toBe(0);
      // The approach waits for the return, also across scan batches.
      if (n > 4) expect(gapCut(poses.slice(0, n), factor)).toBe(0);
    }
    expect(bridgeGap(poses, factor, TABLE)).toBe(19);
    const filled = poses.slice(4, 23);
    expect(filled.every((p) => p.covered && p.reconstructed)).toBe(true);
    // A straight line between both ends would stay at 330.
    const furthest = Math.max(...filled.map((p) => p.ball!.x));
    expect(furthest).toBeGreaterThan(340);
    expect(furthest).toBeLessThan(400);
    expect(gapCut(poses, factor)).toBe(poses.length);
    expect(bridgeGap(poses, factor, TABLE)).toBe(0);
  });

  it('takes the guess of the networks only where nothing else is known', () => {
    const guess = { x: 500, y: 300 };
    const poses = film(1, [300, null, null]).map((p) => ({ ...p, guess }));
    poses[2]!.outsideView = true;
    fillGuesses(poses);
    expect(poses.map((p) => p.ball?.x)).toEqual([300, 500, undefined]);
    expect(poses.map((p) => !!p.reconstructed)).toEqual([false, true, false]);
  });

  it('uses a short glimpse of the ball between two gaps', () => {
    const poses = film(1, [300, 310, 320, 330, ...hidden(5), 390, ...hidden(1)]);
    expect(bridgeGap(poses.slice(0, -1), 1, TABLE)).toBe(0);
    expect(bridgeGap(poses, 1, TABLE)).toBe(5);
    expect(poses[6]!.ball!.x).toBeCloseTo(360, 0);
  });

  it('stays on the table and invents nothing after a goal, a cut or a long time', () => {
    const wall = film(1, [60, 45, 30, 20, ...hidden(20), 20, 30, 45, 60]);
    expect(bridgeGap(wall, 1, TABLE)).toBe(20);
    expect(Math.min(...wall.map((p) => p.ball!.x))).toBeGreaterThanOrEqual(TABLE.ballDiameter / 2);

    const ends = [300, 310, 320, 330] as const;
    const goal = film(1, [...ends, ...hidden(20), ...ends]);
    goal[10]!.action = { event: null, goal: 'home' };
    const cut = film(1, [...ends, ...hidden(20), ...ends]);
    cut[10]!.outsideView = true;
    const long = film(1, [...ends, ...hidden(70), ...ends]);
    for (const poses of [goal, cut, long]) {
      expect(bridgeGap(poses, 1, TABLE)).toBe(0);
      expect(gapCut(poses.slice(0, -1), 1)).toBe(poses.length - 1);
    }
  });
});
