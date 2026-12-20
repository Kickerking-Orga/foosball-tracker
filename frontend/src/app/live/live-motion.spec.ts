import {describe, expect, it} from 'vitest';
import type {FrameResult} from '../vision/frame-analyzer';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {LIVE_MOTION_MAX_DELAY, LiveMotion} from './live-motion';

function picture(time: number, offset = 0, raised = false, x?: number): FrameResult {
  return {
    time,
    rods: table.rods.map((rod) => ({
      rod,
      figures: rod.figures.map((y) => y + offset),
      seen: rod.figures.map(() => true),
      raised,
      raisedForward: true,
    })),
    ball: x === undefined ? null : {x, y: 240},
    tracked: {x: 130, y: 300},
    goal: null,
    speed: 0,
    event: null,
    lanes: null,
    positions: null,
    measured: null,
    straightOpen: false,
  };
}

function shot(samples: [number, number][]): FrameResult {
  const trail = samples.map(([t, x]) => ({t, p: {x, y: 240}}));
  const start = trail[0]!,
    end = trail.at(-1)!;
  return {
    ...picture(end.t),
    event: {
      kind: 'shot',
      time: start.t,
      speedKmh: 18,
      bank: false,
      from: start.p,
      to: end.p,
      rod: table.rods[6]!,
      trail,
    },
  };
}

describe('live motion', () => {
  it('keeps the pin angle on a measured or partly covered ball, including a paused second pass', () => {
    const motion = new LiveMotion(table);
    const rod = table.rods[2]!;
    const ball = {x: rod.x - 40, y: rod.figures[1]!};
    const holding = {rod: rod.index, tilt: 0.6};
    const before = motion.update(picture(0, 0, true));
    expect(before.tilts![2]).toBe(1);
    const paused = motion.update({...picture(0, 0, true), ball, holding});
    expect(paused.raised[2]).toBe(false);
    expect(paused.tilts![2]).toBe(0.6);
    expect(before.tilts![2]).toBe(1);
    const covered = motion.update({
      ...picture(0.04, 7, true),
      tracked: {...ball, y: ball.y + 7},
      estimatedPin: true,
      holding,
    });
    expect(covered.tilts![2]).toBe(0.6);
    expect(covered.ball!.y - covered.offsets[2]!).toBeCloseTo(ball.y);
    const released = motion.update(picture(0.14, 7, false, ball.x - 80));
    expect(released.tilts![2]).toBe(0);
    expect(released.heldRod).toBeUndefined();
  });

  it('also bridges a briefly lost rim as the foot lifts off a stationary ball', () => {
    const sample = (x: number) =>
      LiveMotion.recorded(table, [
        {...picture(0, 0, false, 580), holding: {rod: 4, tilt: 0.6}},
        picture(1 / 60),
        picture(2 / 60),
        picture(3 / 60),
        {...picture(4 / 60), coveredBall: true, tracked: {x, y: 240}},
      ])(2 / 60)!;
    expect(sample(582).ball?.x).toBeCloseTo(581);
    expect(sample(582).tilts![4]).toBeCloseTo(0.3);
    expect(sample(650).ball).toBeNull();
  });

  it('moves a contact and its ball together through an interpolated replay', () => {
    const rod = table.rods[5]!;
    const pin = (time: number, offset: number, tilt: number): FrameResult => ({
      ...picture(time, offset),
      ball: {x: rod.x + 40, y: rod.figures[1]! + offset},
      holding: {rod: 5, tilt},
    });
    const sample = LiveMotion.recorded(table, [pin(0, 0, -0.6), pin(0.08, 60, -0.62)]);
    const halfway = sample(0.04)!;
    expect(halfway.tilts![5]).toBeCloseTo(-0.61);
    expect(halfway.offsets[5]).toBeCloseTo(30);
    expect(halfway.ball!.y).toBeCloseTo(rod.figures[1]! + 30);
  });

  it('bridges the toe occluding a stationary ball only between close observations', () => {
    const rod = table.rods[2]!;
    const ball = {x: rod.x - 40, y: rod.figures[1]!};
    const acquisition = (x: number) =>
      LiveMotion.recorded(table, [
        {...picture(0), ball: {...ball, x}},
        picture(0.04),
        {...picture(0.08), tracked: ball, estimatedPin: true, holding: {rod: 2, tilt: 0.6}},
      ]);
    const near = acquisition(ball.x + 5)(0.04)!;
    expect(near.tilts![2]).toBeCloseTo(0.3);
    expect(near.ball!.x).toBeCloseTo(ball.x + 2.5);
    expect(acquisition(ball.x + 80)(0.04)!.ball).toBeNull();
  });

  it('does not leave a stale contact on a recovered shot', () => {
    const rod = table.rods[2]!;
    const pinned = (time: number): FrameResult => ({
      ...picture(time),
      tracked: {x: rod.x - 40, y: rod.figures[1]!},
      estimatedPin: true,
      holding: {rod: 2, tilt: 0.6},
    });
    const sample = LiveMotion.recorded(table, [
      pinned(0),
      pinned(0.04),
      pinned(0.08),
      pinned(0.12),
      shot([
        [0.02, 290],
        [0.08, 170],
        [0.14, 40],
      ]),
    ]);
    expect(sample(0)!.tilts![2]).toBe(0.6);
    expect(sample(0.04)!.tilts![2]).toBeLessThan(0.6);
    expect(sample(0.12)!.tilts![2]).toBe(0);
    expect(sample(0.12)!.heldRod).toBeUndefined();
  });

  it('centres short confirmed turns on the video clock without lifting for single-frame noise', () => {
    const frames = Array.from({length: 36}, (_, i) =>
      picture(i / 60, 0, i === 5 || (i >= 13 && i <= 16)),
    );
    const sample = LiveMotion.recorded(table, frames);
    expect(sample(5 / 60)!.tilts![2]).toBe(0);
    expect(sample(14 / 60)!.tilts![2]).toBeGreaterThan(0.7);
    expect(sample(14 / 60)!.tilts![5]).toBeLessThan(-0.7);
    expect(sample(23 / 60)!.tilts![5]).toBe(0);
    expect(sample(13 / 60)!.tilts![2]).toBeLessThan(sample(14 / 60)!.tilts![2]!);
  });

  it('rejects a two-frame reversal inside a continuously lifted row', () => {
    const frames = Array.from({length: 24}, (_, i) => picture(i / 60, 0, true));
    for (const p of frames.slice(9, 11)) p.rods[5]!.raisedForward = false;
    const sample = LiveMotion.recorded(table, frames);
    for (const p of frames) expect(sample(p.time)!.tilts![5]).toBe(-1);
  });

  it('shows a brief lift above a stationary estimated pin and keeps the ball in place', () => {
    const frames = Array.from({length: 30}, (_, i) => ({
      ...picture(i / 60, 0, i >= 12 && i <= 16),
      holding: {rod: 2, tilt: 0.6},
      estimatedPin: true,
    }));
    const sample = LiveMotion.recorded(table, frames);
    expect(sample(14 / 60)!.tilts![2]).toBeGreaterThan(0.9);
    expect(sample(14 / 60)!.heldRod).toBeUndefined();
    expect(sample(14 / 60)!.ball).toEqual(sample(8 / 60)!.ball);
    expect(sample(20 / 60)!.tilts![2]).toBe(0.6);
    expect(sample(20 / 60)!.heldRod).toBe(2);
  });

  it('suppresses jitter, a jump by one player and repeated false lifts', () => {
    const motion = new LiveMotion(table);
    const rod = table.rods[5]!;
    const start = -90;
    motion.update(picture(0, start));
    for (let i = 1; i <= 60; i++) {
      const wrong = i >= 5 && i <= 20;
      const frame = picture(i / 60, start + (wrong ? 183 : i % 2 ? 2 : -2), i % 7 < 4);
      if (wrong) frame.rods[rod.index]!.seen[0] = false;
      const pose = motion.update(frame);
      expect(pose.offsets[rod.index]).toBe(start);
      expect(pose.tilts![rod.index]).toBe(0);
      expect(pose.raised[rod.index]).toBe(false);
    }
  });

  it('keeps real pulls and turns and animates the two teams in opposite directions', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0));
    const poses = Array.from({length: 18}, (_, k) =>
      motion.update(picture((k + 1) / 60, Math.min(80, (k + 1) * 16), true)),
    );
    expect(poses[6]!.offsets[5]).toBeGreaterThan(74);
    const turning = poses.find((p) => p.tilts![5]! < 0 && p.tilts![5]! > -1)!;
    expect(turning.tilts![2]).toBeCloseTo(-turning.tilts![5]!);
    expect(poses.at(-1)!.tilts![5]).toBe(-1);
    expect(poses.at(-1)!.raisedForward![5]).toBe(true);
    const unseen = picture(0.32);
    unseen.rods = [];
    expect(motion.update(unseen).offsets[5]).toBe(poses.at(-1)!.offsets[5]);
  });

  it('interpolates rods and fast shots at low analysis fps without extrapolating', () => {
    const motion = new LiveMotion(table);
    expect(motion.sample(0)).toBeNull();
    motion.update(picture(0, 0, false, 130));
    const end = motion.update(picture(0.1, 70, false, 790));
    expect(end.ball?.x).toBe(790);
    const middle = motion.sample(0.15)!;
    expect(middle.offsets[5]).toBeGreaterThan(10);
    expect(middle.offsets[5]).toBeLessThan(65);
    expect(middle.ball!.x).toBeGreaterThan(130);
    expect(middle.ball!.x).toBeLessThan(790);
    expect(motion.sample(5)).toEqual(end);
  });

  it('orders frames through abrupt cadence changes', () => {
    const motion = new LiveMotion(table);
    for (const [i, t] of [0, 0.12, 0.125, 0.13, 0.14, 0.18].entries()) {
      motion.update(picture(t, 0, false, 100 + 30 * i));
    }
    const xs = Array.from({length: 75}, (_, i) => motion.sample(i * 0.005)!.ball!.x);
    expect(xs).toEqual(xs.slice().sort((a, b) => a - b));
    expect(xs.at(-1)).toBe(250);
  });

  it('recovers the full flight of a blurred shot even if the pin persisted after release', () => {
    const motion = new LiveMotion(table);
    // At 60 fps this shot takes 167 ms. The detector sees the first streak at frame 40,
    // but still reports a pin up to frame 46 and confirms the flight only at frame 50.
    for (let i = 0; i < 50; i++) {
      motion.update({...picture(i / 60), estimatedPin: i <= 46, tracked: {x: 888, y: 240}});
    }
    const end = motion.update(
      shot([
        [40 / 60, 850],
        [42 / 60, 690],
        [45 / 60, 470],
        [47 / 60, 300],
        [50 / 60, 56],
      ]),
    );
    expect(end.ball?.x).toBe(56);
    expect(motion.sample(50 / 60)!.ball!.x).toBeGreaterThan(850);
    const positions = Array.from(
      {length: 11},
      (_, i) => motion.sample((40 + i) / 60 + LIVE_MOTION_MAX_DELAY)!.ball!.x,
    );
    expect(positions[0]).toBe(850);
    expect(positions[2]).toBe(690);
    expect(positions[6]).toBeCloseTo(385);
    expect(positions[10]).toBe(56);
    expect(positions).toEqual(positions.slice().sort((a, b) => b - a));
    expect(motion.update(picture(50 / 60)).ball).toEqual(end.ball);
    motion.update(picture(51 / 60));
    expect(motion.sample(51 / 60 + LIVE_MOTION_MAX_DELAY)!.ball).toBeNull();
  });

  it('does not continue a shot through an unobserved long gap or a confirmed goal', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0));
    motion.update({...picture(0.02), goal: 'away'});
    motion.update(picture(0.04));
    motion.update(picture(0.06));
    motion.update(picture(0.08));
    motion.update(picture(0.1));
    motion.update(
      shot([
        [0, 670],
        [0.02, 570],
        [0.04, 470],
        [0.12, 70],
      ]),
    );
    expect(motion.sample(0.055)!.ball).toBeNull();
    expect(motion.sample(0.075)!.ball).toBeNull();
    expect(motion.sample(0.095)!.ball?.x).toBe(470);
    expect(motion.sample(0.135)!.ball).toBeNull();
    expect(motion.sample(0.175)!.ball?.x).toBe(70);
  });

  it('bridges only short confirmed gaps and never renders an ordinary prediction', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0, 0, false, 300));
    const missed = motion.update(picture(0.02));
    expect(missed.ball).toBeNull();
    expect(motion.sample(0.09)!.ball).toBeNull();
    motion.update(picture(0.04, 0, false, 340));
    expect(motion.sample(0.075)!.ball?.x).toBeCloseTo(320);
    expect(missed.ball).toBeNull();
    motion.update(picture(0.06));
    motion.update(picture(0.16, 0, false, 350));
    expect(motion.sample(0.14)!.ball).toBeNull();
    motion.reset();
    const pin = {...picture(0.18), estimatedPin: true};
    expect(motion.update(pin).ball).toEqual(pin.tracked);
    expect(motion.update({...pin, time: 0.2, goal: 'home'}).ball).toBeNull();
    motion.update(picture(0.22, 0, false, 130));
    expect(motion.sample(0.26)!.ball).toBeNull();
  });

  it('rejects impossible jumps and isolated flashes but keeps a fast rebound at the wall', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0, 0, false, 320));
    expect(motion.update(picture(0.016, 0, false, 1000)).ball).toBeNull();
    motion.update(picture(0.032, 0, false, 320));
    motion.update(picture(0.048, 0, false, 490));
    motion.update(picture(0.064, 0, false, 320));
    expect(motion.sample(0.103)!.ball?.x).toBeCloseTo(320);
    motion.update(picture(0.08, 0, false, 20));
    motion.update(picture(0.096, 0, false, 310));
    expect(motion.sample(0.135)!.ball?.x).toBeCloseTo(20);
  });

  it('restarts on seek and source change, and does not count repeated paused frames as motion', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0));
    for (let k = 0; k < 10; k++) {
      const pose = motion.update(picture(0, 45, true, 300));
      expect(pose.ball?.x).toBe(300);
      expect(pose.raised[2]).toBe(false);
    }
    expect(motion.update(picture(5, 45, true)).offsets[2]).toBe(45);
    expect(motion.update(picture(4.99, -55)).offsets[2]).toBe(-55);
    expect(motion.sample(4.99)!.ball).toBeNull();
    motion.reset();
    expect(motion.sample(5)).toBeNull();
  });
});
