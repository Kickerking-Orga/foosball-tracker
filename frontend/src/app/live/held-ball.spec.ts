import {describe, expect, it} from 'vitest';
import {TABLE} from '../vision/active-table';
import type {Pose} from './goal-chapters';
import {bridgeHeldBall, poseBatchCut} from './held-ball';

function sample(index: number, factor: number, ball: Pose['ball'] = null): Pose {
  return {
    time: (index * factor) / 60,
    ball,
    pin: false,
    speed: 0,
    rods: TABLE.rods.map((rod) => [rod.figures[0]!, (1 << rod.figures.length) - 1, 0]),
  };
}

function slowRoll(factor: number) {
  const rod = TABLE.rods[0]!;
  const poses = Array.from({length: 42}, (_, i) => sample(i, factor));
  poses[0]!.ball = {x: rod.x + 12, y: 340};
  poses[0]!.speed = 50;
  for (let i = 1; i < poses.length; i++) {
    poses[i]!.rods[rod.index]![0] += Math.min(16, i);
    if (i >= 39) poses[i]!.ball = {x: rod.x + 32, y: 341};
  }
  return poses;
}

describe('short occlusions with a confirmed return', () => {
  it.each([1, 4])(
    'confirms a slow roll on the same side of the keeper at source factor %i',
    (factor) => {
      const poses = slowRoll(factor);
      const buffer: Pose[] = [];
      for (const pose of poses.slice(0, -1)) {
        buffer.push(pose);
        expect(bridgeHeldBall(buffer, factor, TABLE)).toBe(0);
        expect(poseBatchCut(buffer, factor, TABLE)).toBe(0);
      }
      expect(buffer[20]!.ball).toBeNull();
      buffer.push(poses.at(-1)!);
      expect(bridgeHeldBall(buffer, factor, TABLE)).toBe(38);
      expect(buffer[20]!.ball!.x).toBeCloseTo(TABLE.rods[0]!.x + 12 + (20 * 20) / 39);
      expect(
        buffer.slice(1, 39).every((p) => p.covered && p.reconstructed && !p.pin && !p.holding),
      ).toBe(true);
      expect(poseBatchCut(buffer, factor, TABLE)).toBeGreaterThan(0);
      expect(bridgeHeldBall(buffer, factor, TABLE)).toBe(0);
    },
  );

  it('uses the last visible edge after a stop behind a midfielder without replacing the approach', () => {
    const rod = TABLE.rods[3]!;
    const poses = Array.from({length: 26}, (_, i) => sample(i, 1));
    poses[0]!.ball = {x: rod.x + 12, y: 340};
    poses[1]!.ball = {x: rod.x - 29, y: 328};
    poses[2]!.ball = {x: rod.x - 38, y: 320};
    poses[1]!.covered = poses[2]!.covered = true;
    poses[2]!.speed = 80;
    for (const pose of poses.slice(-3)) pose.ball = {x: rod.x - 32, y: 332};
    const before = structuredClone(poses);
    expect(bridgeHeldBall(poses.slice(0, -2), 1, TABLE)).toBe(0);
    expect(bridgeHeldBall(poses, 1, TABLE)).toBe(20);
    expect(poses.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(poses.slice(-3)).toEqual(before.slice(-3));
    expect(poses[12]!.ball!.y).toBeCloseTo(320 + (12 * 10) / 21);
  });

  it('leaves uncertain returns, interrupted movements and a change of side untouched', () => {
    const invalid: ((poses: Pose[]) => void)[] = [
      (p) => {
        p[0]!.ball!.x = TABLE.rods[0]!.x - 12;
      },
      (p) => {
        p[0]!.speed = 310;
      },
      (p) => {
        p[0]!.pin = true;
      },
      (p) => {
        p[0]!.covered = true;
      },
      (p) => {
        p[25]!.interrupted = true;
      },
      (p) => {
        p[12]!.rods[0]![2] = 1;
      },
      (p) => {
        p[16]!.rods[0]![1] = 0;
      },
      (p) => {
        p[10]!.rods[0]![0] += 60;
      },
      (p) => {
        p[40]!.ball!.x += 30;
      },
      (p) => {
        p[41]!.covered = true;
      },
      (p) => {
        p[41]!.time += 1;
      },
    ];
    for (const change of invalid) {
      const poses = slowRoll(1);
      change(poses);
      expect(bridgeHeldBall(poses, 1, TABLE)).toBe(0);
      expect(poses.some((p) => p.reconstructed)).toBe(false);
    }
  });
});

it.each([1, 4])(
  'retains the measured approach after a fading pin shadow at factor %i',
  (factor) => {
    const rod = TABLE.rods[2]!;
    const x = rod.x - 39,
      y = rod.figures[1]!;
    const poses = Array.from({length: 181}, (_, i) => sample(i, factor));
    poses[0]!.ball = {x, y};
    poses[0]!.holding = {rod: rod.index, tilt: 0.5};
    // The toe moves while the shadow estimate is still at the original position.
    for (const [i, pose] of poses.entries()) {
      pose.rods[rod.index]![0] += Math.min(60, i * 10);
      if (i > 0 && i < 9) {
        pose.ball = {x: x - 16, y};
        pose.pin = true;
        if (i < 4) pose.holding = poses[0]!.holding;
      }
    }
    const evidence = structuredClone(poses.slice(0, 9));
    const buffer = poses.slice(0, -1);
    expect(poseBatchCut(buffer, factor, TABLE)).toBe(0);
    expect(bridgeHeldBall(buffer, factor, TABLE)).toBe(0);
    poses.at(-1)!.ball = {x, y: y + 60};
    for (const invalid of ['other rod', 'distant shadow', 'cut', 'lift']) {
      const changed = structuredClone(poses);
      if (invalid === 'other rod') changed[2]!.holding = {rod: 3, tilt: 0.4};
      if (invalid === 'distant shadow') changed[4]!.ball!.y += 90;
      if (invalid === 'cut') changed[5]!.interrupted = true;
      if (invalid === 'lift') changed[20]!.rods[rod.index]![2] = 1;
      expect(bridgeHeldBall(changed, factor, TABLE), invalid).toBe(0);
    }
    expect(bridgeHeldBall(poses, factor, TABLE)).toBe(171);
    expect(poses.slice(0, 9)).toEqual(evidence);
    expect(poses[96]).toMatchObject({
      ball: {x, y: y + 60},
      covered: true,
      reconstructed: true,
      pin: false,
    });
  },
);

it('waits across a brief reappearing rim for the same pin and preserves the visible edge', () => {
  const rod = TABLE.rods[6]!;
  const ball = {x: rod.x - 42, y: rod.figures[0]!};
  const poses = Array.from({length: 20}, (_, i) => sample(i, 1));
  for (const p of [poses[0]!, poses.at(-1)!]) {
    p.pin = true;
    p.ball = ball;
    p.holding = {rod: rod.index, tilt: 0.6};
  }
  for (const p of poses.slice(17, 19)) {
    p.reconstructed = p.covered = true;
    p.ball = {x: ball.x, y: ball.y + 5};
  }
  const last = poses.slice(0, -1);
  expect(bridgeHeldBall(last, 1, TABLE)).toBe(0);
  expect(poseBatchCut(last, 1, TABLE)).toBe(0);
  const displaced = structuredClone(poses);
  displaced[17]!.ball!.y += 60;
  expect(bridgeHeldBall(displaced, 1, TABLE)).toBe(0);
  expect(bridgeHeldBall(poses, 1, TABLE)).toBe(16);
  expect(poses[8]!.ball).toEqual(ball);
  expect(poses[17]!.ball!.y).toBe(ball.y + 5);
  expect(bridgeHeldBall(poses, 1, TABLE)).toBe(0);
});
