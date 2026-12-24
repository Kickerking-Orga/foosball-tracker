import {describe, expect, it} from 'vitest';
import type {FrameResult} from '../vision/frame-analyzer';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {LIVE_MOTION_MAX_DELAY, LiveMotion} from './live-motion';
import {framePose} from './goal-chapters';
import {indexedMotion, restorePose} from './goal-review';
import {PoseTrack} from './pose-track';
import {DEFAULT_SETTINGS} from './live-storage';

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
  it('lets a ball that disappears live roll on for a moment and marks it as estimated', () => {
    const motion = new LiveMotion(table);
    for (let i = 0; i < 5; i++) motion.update(picture(i / 50, 0, false, 500 + 20 * i));
    const last = motion.update(picture(0.1, 0, false, 600));
    expect(last.estimated).toBe(false);
    const hidden = motion.update(picture(0.2));
    expect(hidden.estimated).toBe(true);
    // 1000 mm/s, slowed down by friction.
    expect(hidden.ball!.x).toBeGreaterThan(680);
    expect(hidden.ball!.x).toBeLessThan(700);
    expect(motion.update(picture(0.35)).ball!.x).toBeGreaterThan(hidden.ball!.x);
    expect(motion.update(picture(0.45)).ball).toBeNull();
  });

  it('lets a hidden ball glide to the place the networks suppose, half transparent', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0, 0, false, 500));
    const hidden = (time: number, x: number) => ({
      ...picture(time),
      tracked: null,
      guess: {x, y: 240},
    });
    const first = motion.update(hidden(0.04, 600));
    expect(first.estimated).toBe(true);
    expect(first.ball!.x).toBeGreaterThan(500);
    expect(first.ball!.x).toBeLessThan(600);
    for (let t = 0.08; t < 0.6; t += 0.04) motion.update(hidden(t, 600));
    expect(motion.update(hidden(0.6, 600)).ball!.x).toBeCloseTo(600, 0);
    // The next measurement counts at once, however far away it is.
    const seen = motion.update(picture(0.64, 0, false, 900));
    expect(seen.ball!.x).toBe(900);
    expect(seen.estimated).toBe(false);
  });

  it('does not let the ball roll on after a goal, and prefers the next real position', () => {
    const motion = new LiveMotion(table);
    for (let i = 0; i < 5; i++) motion.update(picture(i / 50, 0, false, 500 + 20 * i));
    motion.update({...picture(0.1), goal: 'home'});
    expect(motion.update(picture(0.12)).ball).toBeNull();

    motion.reset();
    for (let i = 0; i < 5; i++) motion.update(picture(i / 50, 0, false, 500 + 20 * i));
    motion.update(picture(0.1));
    const back = motion.update(picture(0.12, 0, false, 560));
    expect(back.ball!.x).toBe(560);
    expect(back.estimated).toBe(false);
  });

  const cut = (time: number): FrameResult => ({
    ...picture(time),
    outsideView: true,
    tracked: null,
    rods: table.rods.map((rod) => ({
      rod,
      figures: rod.figures,
      seen: rod.figures.map(() => false),
    })),
  });

  it('freezes the complete live pose through a cut, then immediately takes the new view', () => {
    const motion = new LiveMotion(table);
    motion.update(cut(0));
    expect(motion.sample(0)).toBeNull();
    const before = motion.update({...picture(1, 37, true, 330), holding: {rod: 2, tilt: 0.53}});
    for (const t of [1.01, 1.03, 1.03, 8, 21]) {
      expect(motion.update(cut(t))).toBe(before);
      expect(motion.sample(t)).toBe(before);
    }
    const returned = motion.update(picture(21.01, -65, false, 995));
    expect(returned.offsets[2]).toBe(-65);
    expect(returned.ball?.x).toBe(995);
    expect(returned.heldRod).toBeUndefined();
    expect(returned.tilts![2]).toBe(0);
    motion.reset();
    motion.update(cut(22));
    expect(motion.sample(22)).toBeNull();
  });

  it('keeps cuts separate from real no-ball frames and stops interpolation at both boundaries', () => {
    const sequence = [
      cut(0),
      picture(1, 15, true, 295),
      cut(1.02),
      cut(1.04),
      picture(1.06, -40, false, 950),
      picture(1.08, -40),
      cut(1.1),
    ];
    const poses = sequence.map((frame) => framePose(frame, frame.time * 2));
    const at = indexedMotion(poses, table, 2);
    expect(at(0)).toBeNull();
    expect(at(2.01)).toEqual(at(2));
    expect(at(2.04)).toEqual(at(2));
    expect(at(2.11)).toEqual(at(2));
    expect(at(2.12)?.offsets[2]).toBe(-40);
    expect(at(2.12)?.ball?.x).toBe(950);
    expect(at(2.2)?.ball).toBeNull();
  });

  it('recovers the last on-table time across scan batches without inventing image evidence', () => {
    const track = new PoseTrack();
    const append = (...frames: FrameResult[]) =>
      track.append(frames.map((frame) => framePose(frame, frame.time)));
    append(cut(0), cut(0.01));
    append(picture(0.02, 20, false, 310));
    append(cut(0.04), cut(0.06));
    append(cut(11), picture(11.02, 45, true, 580));
    expect(track.presentationTime(0.01)).toBeNull();
    expect(track.presentationTime(0.02)).toBe(0.02);
    expect(track.presentationTime(9.25)).toBe(0.02);
    expect(track.presentationTime(11.02)).toBe(11.02);
    expect(track.presentationTime(0.04)).toBe(0.02);
    expect(track.at(11, 1)).toMatchObject({outsideView: true, ball: null});
    const restored = restorePose(picture(11), track.at(11, 1)!, 1, table, DEFAULT_SETTINGS);
    expect(restored.outsideView).toBe(true);
    expect(restored.lanes).toBeNull();
    track.clear();
    expect(track.presentationTime(9.25)).toBe(9.25);
  });

  it('preserves partial forward and backward rotations through the index and both camera sides', () => {
    const track = new PoseTrack();
    const frames = Array.from({length: 8}, (_, i) => {
      const frame = picture(i / 60);
      frame.rods[2]!.tilt = frame.rods[5]!.tilt = i < 4 ? 0.367 : -0.782;
      return framePose(frame, frame.time);
    });
    track.append(frames);
    const early = restorePose(picture(0), track.at(0, 1)!, 1, table, DEFAULT_SETTINGS);
    expect(early.rods[2]).toMatchObject({tilt: 0.37, raised: false});
    const late = restorePose(picture(0.1), track.at(0.1, 1)!, 1, table, DEFAULT_SETTINGS);
    expect(late.rods[5]).toMatchObject({tilt: -0.78, raised: true, raisedForward: false});
    const sample = indexedMotion(track.between(-1, 1), table, 1);
    expect(sample(0)!.tilts![2]).toBeCloseTo(0.37);
    expect(sample(0)!.tilts![5]).toBeCloseTo(-0.37);
    expect(sample(7 / 60)!.tilts![2]).toBeCloseTo(-0.78);
    expect(sample(7 / 60)!.tilts![5]).toBeCloseTo(0.78);
  });

  it('follows gradual measured turns even when no two angles are identical', () => {
    const motion = new LiveMotion(table);
    for (let i = 0; i <= 8; i++) {
      const frame = picture(i / 60);
      frame.rods[5]!.tilt = i * 0.1;
      const pose = motion.update(frame);
      expect(pose.tilts![5]).toBeCloseTo(-0.1 * i);
    }
  });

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
    for (const p of frames) expect(sample(p.time)!.tilts![5]).toBeCloseTo(-1);
  });

  it('steadies a resting foot, follows a fast turn and never swings the long way round', () => {
    const angles = [
      ...Array.from({length: 20}, (_, i) => (i === 9 ? -0.6 : i % 3 ? 0.33 : 0.28)),
      ...[0.6, 0.9, 1.2, ...Array.from({length: 12}, () => 1.5)],
      ...[1.8, -1.9, ...Array.from({length: 20}, () => -1.6)],
    ];
    const frames = angles.map((tilt, i) => {
      const frame = picture(i / 60);
      frame.rods[2]!.tilt = tilt;
      return frame;
    });
    const live = new LiveMotion(table);
    const direct = frames.map((frame) => live.update(frame).tilts![2]!);
    const sample = LiveMotion.recorded(table, frames);
    const recorded = frames.map((frame) => sample(frame.time)!.tilts![2]!);
    for (const shown of [direct, recorded]) {
      const resting = shown.slice(3, 17);
      expect(Math.max(...resting) - Math.min(...resting)).toBeLessThan(0.06);
      expect(resting[0]).toBeGreaterThan(0.27);
      expect(shown.at(-1)).toBeCloseTo(-1.6);
      expect(Math.min(...shown.map(Math.abs))).toBeGreaterThan(0.25);
    }
    expect(recorded[22]).toBeGreaterThan(1.05);
  });

  it('follows a full spin and a foot pointing straight up, live, recorded and packed', () => {
    const turn = (degrees: number[]) =>
      degrees.map((angle, i) => {
        const frame = picture(i / 60);
        frame.rods[2]!.tilt = angle / 90;
        return frame;
      });
    const show = (frames: FrameResult[]) => {
      const live = new LiveMotion(table);
      const sample = LiveMotion.recorded(table, frames);
      const track = new PoseTrack();
      track.append(frames.map((frame) => framePose(frame, frame.time)));
      return {
        live: frames.map((frame) => live.update(frame).tilts![2]! * 90),
        recorded: frames.map((frame) => sample(frame.time)!.tilts![2]! * 90),
        packed: frames.map((frame) => track.at(frame.time, 1)!.rods[2]![2] * 90),
      };
    };
    const spin = [25, 55, 85, 115, 145, 175, -155, -125, -95, -65, -35, -5];
    const spun = show(turn([0, 0, 0, 0, 0, ...spin, 0, 0, 0, 0, 0]));
    expect(Math.max(...spun.live)).toBeGreaterThan(150);
    expect(Math.min(...spun.live)).toBeLessThan(-140);
    expect(spun.live.at(-1)).toBeCloseTo(0, -1);
    expect(spun.recorded[10]).toBeCloseTo(175, -1);
    expect(spun.packed[10]).toBeCloseTo(175, 0);

    // Straight up the measured sign flips at random.
    const up: number[] = Array.from({length: 24}, (_, i) => (i % 2 ? 175 : -175));
    expect(Math.abs(show(turn([0, 0, 0, ...up])).live.at(-1)!)).toBeGreaterThan(170);
    up[12] = 0;
    for (const angle of show(turn(up)).recorded) expect(Math.abs(angle)).toBeGreaterThan(165);
  });

  it.each([30, 60, 90, 120, -60])('turns the whole way round at %i° per frame', (step) => {
    const wrap = (angle: number) => angle - 360 * Math.round(angle / 360);
    const spin = Array.from({length: 360 / Math.abs(step)}, (_, i) => (i + 1) * step);
    const frames = [0, 0, 0, 0, 0, ...spin, 0, 0, 0, 0, 0, 0, 0, 0].map((angle, i) => {
      const frame = picture(i / 60);
      frame.rods[2]!.tilt = wrap(angle) / 90;
      return frame;
    });
    const live = new LiveMotion(table);
    const sample = LiveMotion.recorded(table, frames);
    for (const pose of [
      frames.map((frame) => live.update(frame)),
      frames.map((frame) => sample(frame.time)!),
    ]) {
      const angles = pose.map(({tilts}) => tilts![2]! * 90);
      const turned = angles.slice(1).reduce((sum, a, i) => sum + wrap(a - angles[i]!), 0);
      expect(Math.abs(turned)).toBeCloseTo(360, -1);
    }
  });

  it.each([
    ['stands still for a frame', [90, 175, -175, -90, 0]],
    ['is hidden for a frame', [60, 120, null, -120, -60, 0]],
  ])('completes a recorded turn that %s', (_, spin) => {
    const wrap = (angle: number) => angle - 360 * Math.round(angle / 360);
    const frames = [0, 0, 0, 0, 0, ...spin, 0, 0, 0, 0, 0, 0].map((angle, i) => {
      const frame = picture(i / 60);
      const row = frame.rods[2]!;
      if (angle === null) row.seen = row.seen.map(() => false);
      else row.tilt = angle / 90;
      return frame;
    });
    const sample = LiveMotion.recorded(table, frames);
    const angles = frames.map((frame) => sample(frame.time)!.tilts![2]! * 90);
    const turned = angles.slice(1).reduce((sum, a, i) => sum + wrap(a - angles[i]!), 0);
    expect(Math.abs(turned)).toBeCloseTo(360, -1);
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

  it('bridges short confirmed gaps and marks every other hidden position as estimated', () => {
    const motion = new LiveMotion(table);
    motion.update(picture(0, 0, false, 300));
    const missed = motion.update(picture(0.02));
    expect(missed).toMatchObject({ball: {x: 300, y: 240}, estimated: true});
    expect(motion.sample(0.09)!.estimated).toBe(true);
    motion.update(picture(0.04, 0, false, 340));
    expect(motion.sample(0.075)).toMatchObject({estimated: false});
    expect(motion.sample(0.075)!.ball?.x).toBeCloseTo(320);
    motion.update(picture(0.06));
    motion.update(picture(0.16, 0, false, 350));
    expect(motion.sample(0.14)!.estimated).toBe(true);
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
