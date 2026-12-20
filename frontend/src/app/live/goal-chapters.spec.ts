import { bridgeHeldBall, poseBatchCut } from './held-ball';
import { PoseTrack } from './pose-track';
import { describe, expect, it, vi } from 'vitest';
import { TABLE } from '../vision/active-table';
import type { FrameResult } from '../vision/frame-analyzer';
import type { ShotEvent } from '../vision/shot-detector';
import {
  chapterText,
  bridgePass,
  clockLabel,
  framePose,
  GoalCollector,
  poseAt,
  replayOf,
  type ScanMessage,
} from './goal-chapters';
import { replayMotion, reviewFrame, shotTrace } from './goal-review';
import { DEFAULT_SETTINGS } from './live-storage';
import { VideoIndex } from './video-index';

const point = (x: number) => ({ x, y: 340 });
const shot: ShotEvent = {
  kind: 'shot',
  time: 8,
  rod: TABLE.rods[2]!,
  bank: false,
  from: point(260),
  to: point(50),
  speedKmh: 14,
  trail: [
    { p: point(260), t: 8 },
    { p: point(190), t: 8.02 },
    { p: point(50), t: 8.06 },
  ],
};

function frame(time: number, values: Partial<FrameResult> = {}): FrameResult {
  return {
    time,
    ball: null,
    tracked: null,
    event: null,
    goal: null,
    speed: 0,
    lanes: null,
    positions: null,
    straightOpen: false,
    measured: null,
    rods: TABLE.rods.map((rod) => ({
      rod,
      figures: rod.figures.map((y) => y + 12),
      seen: rod.figures.map((_, i) => i !== 1),
      raised: rod.index === 5,
      raisedForward: false,
      tilt: rod.index === 5 ? -1 : 0,
    })),
    ...values,
  };
}

function chapter(factor = 1) {
  const recorder = new GoalCollector(factor);
  const pin = { estimatedPin: true, tracked: point(290) };
  for (const time of [7.85, 8, 8.02, 8.04]) recorder.push(frame(time, pin));
  recorder.push(frame(8.06, { event: shot }));
  return recorder.push(frame(8.46, { goal: 'away' }))!;
}

function startIndex(factor: number) {
  const workers: MockWorker[] = [];
  class MockWorker {
    onmessage?: (message: { data: ScanMessage }) => void;
    terminate = vi.fn();
    postMessage = vi.fn();
    constructor() {
      workers.push(this);
    }
  }
  vi.stubGlobal('Worker', MockWorker);
  vi.stubGlobal('VideoDecoder', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  const index = new VideoIndex();
  const request = {
    file: new File([], 'game.mp4'),
    factor,
    width: 480,
    height: 270,
    profile: TABLE,
    calibration: { corners: [] },
  };
  index.start(request);

  const send = (data: ScanMessage) => workers[0]!.onmessage!({ data });
  return { index, request, workers, send };
}

describe('goal chapters', () => {
  it('recovers measured actions skipped during playback without repeating a frame or filling a seek', () => {
    try {
      const { index, send } = startIndex(2);
      const rod = TABLE.rods[2]!;
      const frames = [
        frame(8, { ball: point(290), lanes: { rod, lanes: [] } }),
        frame(8.06, { event: shot }),
        frame(8.1),
        frame(8.46, { goal: 'away' }),
        frame(8.5),
        frame(9),
      ];
      send({
        type: 'progress',
        time: 18,
        frames: frames.length,
        poses: frames.map((f) => framePose(f, 2 * f.time)),
      });
      expect(index.played(null, 8)?.[0].lanes?.rod).toBe(rod);
      expect(index.played(8, 8.1)?.map((f) => f.event)).toEqual([shot, null]);
      expect(index.played(8.1, 8.1)).toEqual([]);
      // A slow redraw spans the goal. An explicit seek resets the lower bound.
      expect(index.played(8.1, 8.5)?.map((f) => f.goal)).toEqual(['away', null]);
      expect(index.played(null, 8.5)?.map((f) => f.goal)).toEqual([null]);
      expect(index.played(8.4, 8.5)?.map((f) => f.goal)).toEqual(['away', null]);
      expect(index.played(9, 9.1)).toBeNull();
      index.reset();
      expect(index.played(8, 8.1)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the last filtered 3D pose when seeking into a cut in another scan block', () => {
    try {
      const { index, send } = startIndex(2);
      const before = framePose(frame(1, { ball: point(290), holding: { rod: 2, tilt: 0.53 } }), 2);
      const outside = (t: number) => framePose(frame(t / 2, { outsideView: true }), t);
      send({ type: 'progress', time: 2.04, frames: 2, poses: [before, outside(2.04)] });
      const back = framePose(frame(13, { ball: point(855) }), 26);
      send({ type: 'progress', time: 26, frames: 4, poses: [outside(24), back] });
      expect(index.sample(26)?.ball).toEqual(point(855));
      expect(index.sample(24)).toEqual(index.sample(2));
      expect(index.sample(24)?.tilts?.[2]).toBeCloseTo(0.53);
      expect(index.pose(12)).toMatchObject({ outsideView: true, ball: null });
      index.reset();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps video timestamps at different slow-motion factors', () => {
    for (const factor of [1, 2, 4]) {
      const g = chapter(factor);
      expect(g.start).toBe(4 * factor);
      expect(g.release).toBe(8 * factor);
      expect(g.at).toBe(8.06 * factor);
      expect(g.end).toBeCloseTo(9.11 * factor);
      expect(poseAt(g, 7.85 * factor, factor)?.pin).toBe(true);
      expect(poseAt(g, 8.02 * factor, factor)?.ball).toEqual(point(190));
      expect(poseAt(g, 8.04 * factor, factor)?.ball).toBeNull();
      expect(poseAt(g, 8.24 * factor, factor)).toBeNull();
    }
  });

  it('restores the observed formation even when stepping backwards and never replays a shot event', () => {
    const g = chapter(2);
    const view = (time: number) =>
      reviewFrame(frame(time, { event: shot, rods: [] }), g, 2, TABLE, DEFAULT_SETTINGS);
    expect(view(8.6).goal).toBe('away');
    expect(view(8.6).event).toBeNull();
    expect(view(8.02).ball).toEqual(point(190));
    // A seek lands inside the displayed frame. Keep the time of its observation.
    expect(view(8.028).time).toBe(8.02);
    expect(view(8.028).ball).toEqual(point(190));
    expect(view(8.039).time).toBe(8.02);
    expect(view(8.0399998).time).toBe(8.04);
    expect(view(8.02).lanes).toBeNull();
    expect(view(8.02).event).toBeNull();
    const before = view(7.85);
    expect(before.goal).toBeNull();
    expect(before.estimatedPin).toBe(true);
    expect(before.ball).toBeNull();
    expect(before.tracked).toEqual(point(290));
    expect(before.lanes?.rod.index).toBe(2);
    expect(before.rods).toEqual(frame(7.85).rods);
  });

  it('marks a pin, a one-frame gap and the extrapolation to the goal as estimates', () => {
    const trace = shotTrace(chapter(), TABLE, 1);
    expect(trace.points).toEqual(shot.trail!.map((s) => s.p));
    expect(trace.measured).toEqual([[point(260), point(190)]]);
    expect(trace.inferred).toEqual([
      [point(290), point(260)],
      [point(190), point(50)],
      [point(50), point(0)],
    ]);
  });

  it('does not connect two unrelated scenes or attribute a goal to the other team’s shot', () => {
    const recorder = new GoalCollector(1);
    recorder.push(frame(8.06, { event: shot }));
    recorder.push(frame(6, { ball: point(50) }));
    recorder.push(frame(6, { ball: point(100) }));
    const g = recorder.push(frame(6.4, { goal: 'away' }))!;
    expect(g.shot).toBeNull();
    expect(g.poses).toHaveLength(2);
    expect(g.at).toBe(6);
    recorder.push(frame(8.06, { event: shot }));
    expect(recorder.push(frame(8.46, { goal: 'home' }))?.shot).toBeNull();
  });

  it('synchronises the 3D shot to video time, including slow motion and two-way seeks', () => {
    for (const factor of [1, 4]) {
      const sample = replayMotion(chapter(factor), TABLE, factor);
      expect(sample(8.06 * factor)?.ball).toEqual(point(50));
      expect(sample(8.04 * factor)?.ball?.x).toBeCloseTo(120);
      expect(sample(8.01 * factor)?.ball?.x).toBeCloseTo(225);
      expect(sample(8 * factor)?.ball).toEqual(point(260));
      expect(sample(8.35 * factor)).toBeNull();
      expect(sample(4.5 * factor)).toBeNull();
    }
  });

  it('formats precise UI times and copyable chapter marks', () => {
    expect(clockLabel(59.999, true)).toBe('01:00,00');
    expect(chapterText([{ ...chapter(), at: 85.3 }])).toBe('00:00 Spielbeginn\n01:25 Tor 1 · Gast');
  });

  it('recovers the exact paused pin but drops stale worker answers and positions after release', () => {
    vi.useFakeTimers();
    try {
      const { index, request, workers, send } = startIndex(2);
      const refresh = vi.fn();
      const cancel = index.preview(12, refresh);
      vi.advanceTimersByTime(200);
      const first = workers[1]!;
      cancel();
      expect(first.terminate).toHaveBeenCalled();
      const pin = framePose(
        frame(6, { holding: { rod: 2, tilt: 0.6 }, estimatedPin: true, tracked: point(290) }),
        12,
      );
      const data: ScanMessage = { type: 'preview', poses: [pin, framePose(frame(6.02), 12.04)] };
      first.onmessage!({ data });
      expect(refresh).not.toHaveBeenCalled();
      index.preview(12, refresh);
      vi.advanceTimersByTime(200);
      const second = workers[2]!;
      expect(second.postMessage).toHaveBeenCalledWith({ ...request, previewAt: 12 });
      second.onmessage!({ data });
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(index.pose(6)?.holding).toEqual({ rod: 2, tilt: 0.6 });
      expect(index.pose(6.02)?.ball).toBeNull();
      expect(index.hasScanned(12)).toBe(false);
      expect(index.sample(12)?.heldRod).toBe(2);
      expect(index.sample(12.04)?.ball).toBeNull();
      expect(index.pose(5.99)).toBeNull();
      expect(index.goals()).toEqual([]);
      expect(index.frames()).toBe(0);

      // A confirmed scan supersedes a seek preview, including its initial
      // position in the long replay. The flight comes from the goal chapter.
      const buildUp = framePose(
        frame(2, { tracked: point(580), coveredBall: true, holding: { rod: 4, tilt: 0.6 } }),
        4,
      );
      const full = chapter(2);
      const empty = framePose(frame(6), 12);
      send({
        type: 'progress',
        frames: 4,
        time: 16.92,
        poses: [buildUp, empty, framePose(frame(8), 16), framePose(frame(8.06), 16.12)],
      });
      send({ type: 'goal', goal: full });
      expect(index.pose(6)?.ball).toBeNull();
      expect(index.hasScanned(12)).toBe(true);
      expect(index.sample(12)?.ball).toBeNull();
      expect(index.sample(4)?.heldRod).toBe(4);
      expect(index.sample(16.12)?.ball).toEqual(shot.to);
      const whole = index.fullPlay(full);
      expect(whole.start).toBe(0);
      expect(whole.poses.map((p) => p.time)).toEqual([4, 12, ...full.poses.map((p) => p.time)]);
      expect(index.fullPlay({ ...full, at: 20 }).start).toBe(full.at);
      index.reset();
      expect(index.sample(4)).toBeNull();
      expect(index.sample(12)).toBeNull();
      expect(index.pose(6)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it.each([1, 4])(
    'keeps 3D poses stable across seeks and progress batches at source factor %i',
    (factor) => {
      try {
        const { index, send } = startIndex(factor);
        const poses = Array.from({ length: 241 }, (_, i) => {
          const f = frame(i / 60, { ball: i === 179 ? null : point(300) });
          if (i === 120) f.rods[3]!.raised = true; // An isolated false positive.
          return framePose(f, f.time * factor);
        });
        const missing = poses[179]!.time;
        send({ type: 'progress', time: missing, frames: 180, poses: poses.slice(0, 180) });
        expect(index.sample(missing)?.ball).toBeNull();
        send({ type: 'progress', time: 4 * factor, frames: poses.length, poses: poses.slice(180) });
        expect(index.sample(missing)?.ball).toEqual(point(300));
        const baseline = index.sample(2 * factor);
        expect(baseline?.tilts?.[3]).toBe(0);
        // A seek from a later position must not present the filter's first warm-up frame.
        index.sample(4 * factor);
        index.sample(2.45 * factor);
        expect(index.sample(2 * factor)).toEqual(baseline);
        // Nor should we lose the observation just past the end of the block.
        index.sample(0);
        index.sample(1.5 * factor);
        expect(index.sample(missing)?.ball).toEqual(point(300));
        index.reset();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each([1, 4])(
    'restores a fast shot across a 3D block boundary like the replay at source factor %i',
    (factor) => {
      try {
        const { index, send } = startIndex(factor);
        const trail = [2.97, 3.02, 3.07, 3.12, 3.17].map((t, i) => ({
          t,
          p: point(1000 - 216 * i),
        }));
        const event = { ...shot, time: 2.97, trail, from: trail[0]!.p, to: trail.at(-1)!.p };
        const sequence = [2.97, 2.995, 3.02, 3.07, 3.12, 3.17].map((t) =>
          frame(t, { event: t === 3.17 ? event : null }),
        );
        const collector = new GoalCollector(factor);
        for (const result of sequence) collector.push(result);
        const confirmation = frame(3.57, { goal: 'away' });
        const goal = collector.push(confirmation)!;
        sequence.push(confirmation, frame(3.75, { ball: point(600) }));
        const poses = sequence.map((f) => framePose(f, f.time * factor));
        send({ type: 'progress', time: 3.75 * factor, frames: poses.length, poses });
        const time = 2.995 * factor;
        expect(index.sample(time)?.ball).toBeNull();
        send({ type: 'goal', goal });
        const replay = replayMotion(goal, TABLE, factor);
        expect(replay(time)?.ball?.x).toBeCloseTo(892);
        expect(index.sample(time)?.ball).toEqual(replay(time)?.ball);
        expect(index.sample(3.75 * factor)?.ball).toEqual(point(600));
        index.reset();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('indexes during playback without WebCodecs and deduplicates repeated passes', () => {
    vi.stubGlobal('VideoDecoder', undefined);
    try {
      const index = new VideoIndex();
      index.start({
        file: new File([], 'video.mp4'),
        factor: 1,
        width: 480,
        height: 270,
        profile: TABLE,
        calibration: { corners: [] },
      });
      expect(index.status()).toBe('playback');
      for (const time of [8, 4, 8]) {
        index.observe(frame(time, { ball: point(45) }));
        index.observe(frame(time + 0.4, { goal: 'away' }));
      }
      expect(index.goals().map((g) => g.at)).toEqual([4, 8]);
      const goal = index.goals()[0]!;
      index.toggleExport(goal);
      expect(index.includes({ ...goal, at: goal.at + 0.03 })).toBe(false);
      expect(index.goals().length).toBe(2);
      index.reset();
      expect(index.includes(goal)).toBe(true);
      expect(index.goals()).toEqual([]);
      expect(index.status()).toBe('idle');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('occluded holds', () => {
  const rod = TABLE.rods[4]!;
  const ball = (y: number) => ({ x: rod.x - 36, y });
  function hold(count: number, move: boolean, factor = 1) {
    return Array.from({ length: count + 1 }, (_, k) => {
      const t = k / count;
      const shift = move
        ? 80 * t - 40 + 16 * Math.sin(Math.PI * t)
        : 14 * Math.cos(2 * Math.PI * t);
      const f = frame(k / 30);
      const row = f.rods[rod.index]!;
      row.figures = rod.figures.map((y) => y + shift);
      if (k === 0 || k === count) {
        f.ball = ball(rod.figures[2]! + (move ? shift : 0));
        if (move) f.holding = { rod: rod.index, tilt: 0.6 };
      }
      return framePose(f, f.time * factor);
    });
  }

  it.each([1, 4])(
    'follows changes of direction across scan batches without inventing pins at source factor %i',
    (factor) => {
      const poses = hold(144, true, factor);
      const buffer = poses.slice(0, 100);
      expect(bridgeHeldBall(buffer, factor, TABLE)).toBe(0);
      expect(poseBatchCut(buffer, factor, TABLE)).toBe(0);
      buffer.push(...poses.slice(100));
      expect(bridgeHeldBall(buffer, factor, TABLE)).toBe(143);
      const middle = buffer[72]!;
      expect(middle.ball).toEqual(ball(356));
      expect(middle.pin).toBe(false);
      expect(middle.covered).toBe(true);
      expect(middle.holding).toBeUndefined();
      const track = new PoseTrack();
      track.append(buffer);
      expect(track.at(middle.time, factor)?.reconstructed).toBe(true);
      const replay = { ...chapter(factor), poses: buffer };
      const shown = reviewFrame(
        frame(middle.time / factor),
        replay,
        factor,
        TABLE,
        DEFAULT_SETTINGS,
      );
      expect(shown.tracked).toEqual(middle.ball);
      expect(shown.ball).toBeNull();
      expect(shown.lanes).toBeNull();
      expect(shown.estimatedPin).toBe(false);
      expect(shown.reconstructed).toBe(true);
      // A sub-millimetre difference is expected from the renderer's jitter filter.
      const shownBall = replayMotion(replay, TABLE, factor)(middle.time)?.ball;
      expect(shownBall?.x).toBe(middle.ball!.x);
      expect(Math.abs(shownBall!.y - middle.ball!.y)).toBeLessThan(1);
    },
  );

  it('keeps a stationary ball near the same foot instead of dragging it along with an obscured edge', () => {
    const poses = hold(100, false);
    poses[1]!.ball = ball(320);
    poses[1]!.covered = true;
    expect(bridgeHeldBall(poses, 1, TABLE)).toBe(99);
    for (const p of poses) expect(p.ball).toEqual(ball(340));
    expect(poses[0]!.covered).toBeFalsy();
    expect(poses.at(-1)!.covered).toBeFalsy();
  });

  it('requires continuous evidence before and after the gap and rejects jumps, shots and raised rods', () => {
    for (const invalid of [
      'missing',
      'other',
      'jump',
      'speed',
      'raised',
      'hidden',
      'switch',
      'shot',
      'clock',
      'end',
      'far',
    ]) {
      const poses = hold(70, false);
      const p = poses[30]!,
        end = poses.at(-1)!;
      const row = p.rods[rod.index]!;
      if (invalid === 'missing') poses[0]!.ball = null;
      if (invalid === 'other') end.ball = ball(219);
      if (invalid === 'jump') row[0] += 100;
      if (invalid === 'speed') end.speed = 1800;
      if (invalid === 'raised') row[2] = 1;
      if (invalid === 'hidden') row[1] &= ~(1 << 2);
      if (invalid === 'switch') end.ball!.x = rod.x + 36;
      if (invalid === 'shot') poses[30] = framePose(frame(1, { event: shot }), 1);
      if (invalid === 'clock') poses.splice(30, 12);
      if (invalid === 'end') end.ball = null;
      if (invalid === 'far') end.ball!.x -= 80;
      expect(bridgeHeldBall(poses, 1, TABLE), invalid).toBe(0);
      expect(poses.some((p) => p.reconstructed)).toBe(false);
    }
    const long = hold(155, false);
    expect(bridgeHeldBall(long, 1, TABLE)).toBe(0);
    expect(poseBatchCut(long.slice(0, -1), 1, TABLE)).toBeGreaterThan(0);
  });

  it('repairs the same held position inside the goal collector without changing analysis results', () => {
    const collector = new GoalCollector(1, TABLE);
    const frames = Array.from({ length: 61 }, (_, i) =>
      frame(i / 30, { ball: i === 0 || i === 60 ? ball(352) : null }),
    );
    for (const f of frames) collector.push(f);
    const g = collector.push(frame(2.4, { goal: 'away' }))!;
    expect(g.poses[30]?.ball).toEqual(ball(352));
    expect(g.poses[30]?.reconstructed).toBe(true);
    expect(frames[30]!.ball).toBeNull();
    expect(frames[30]!.tracked).toBeNull();
  });
});

describe('indexed build-up to a goal', () => {
  it('repairs only short passes between actual detections, in the source clock', () => {
    for (const factor of [1, 4]) {
      const poses = [
        framePose(frame(0, { ball: point(630) }), 0),
        framePose(frame(0.04, { coveredBall: true, tracked: point(630) }), 0.04 * factor),
        framePose(frame(0.08), 0.08 * factor),
        framePose(frame(0.12, { ball: point(510) }), 0.12 * factor),
      ];
      bridgePass(poses, factor, TABLE.ballDiameter);
      expect(poses.map((p) => p.ball?.x)).toEqual([630, 590, 550, 510]);
      expect(poses.map((p) => !!p.covered)).toEqual([false, true, true, false]);
      const replay = { ...chapter(factor), poses };
      const review = reviewFrame(frame(0.08), replay, factor, TABLE, DEFAULT_SETTINGS);
      expect(review.ball).toBeNull();
      expect(review.tracked).toEqual(point(550));
      expect(review.coveredBall).toBe(true);
      expect(review.lanes).toBeNull();
      expect(replayMotion(replay, TABLE, factor)(0.08 * factor)?.ball).toEqual(point(550));
    }
  });

  it('corrects a lingering rim at 150 ms without extending a blank interval', () => {
    for (const missing of [true, false]) {
      const poses = Array.from({ length: 10 }, (_, i) =>
        framePose(
          frame(
            i / 60,
            i === 0
              ? { ball: point(620) }
              : i === 9
                ? { ball: point(503) }
                : missing
                  ? {}
                  : { tracked: point(625 + i), coveredBall: true },
          ),
          i / 60,
        ),
      );
      bridgePass(poses, 1, TABLE.ballDiameter);
      expect(poses[8]!.ball).toEqual(missing ? null : point(516));
    }
  });

  it('does not bridge a teleport, an interruption or an inferred pin', () => {
    for (const [end, x, pin] of [
      [0.06, 820, false],
      [0.4, 610, false],
      [0.06, 610, true],
    ] as const) {
      const poses = [
        framePose(frame(0, { ball: point(580) }), 0),
        framePose(frame(0.04), 0.04),
        framePose(
          frame(end, { ball: pin ? null : point(x), tracked: point(x), estimatedPin: pin }),
          end,
        ),
      ];
      bridgePass(poses, 1, TABLE.ballDiameter);
      expect(poses[1]!.ball).toBeNull();
    }
  });

  it('preserves timestamp precision, covered positions and raised feet across scan batches', () => {
    const track = new PoseTrack();
    const held = framePose(
      frame(1.05, { tracked: point(580), coveredBall: true, holding: { rod: 4, tilt: 0.6 } }),
      2.1,
    );
    track.append([framePose(frame(1), 2)]);
    track.append([held, framePose(frame(1.07, { ball: point(555), speed: 137 }), 2.14)]);
    expect(track.at(2.099, 2)?.time).toBe(2);
    const stored = track.at(2.1, 2)!;
    expect(stored.ball).toEqual(point(580));
    expect(stored.covered).toBe(true);
    expect(stored.holding?.tilt).toBeCloseTo(0.6);
    expect(stored.rods).toEqual(held.rods);
    expect(track.at(2.145, 2)?.speed).toBe(137);
    expect(track.between(2, 2.14).map((p) => p.time)).toEqual([2, 2.1]);
    expect(track.at(2.35, 2)).toBeNull();
    track.clear();
    expect(track.at(2.1, 2)).toBeNull();
  });
});

describe('broadcast goal replays', () => {
  it('requires a slower repeat with matching centres over a long flight', () => {
    const trail = [510, 420, 275, 133, 33].map((x, i) => ({ p: point(x), t: i / 60 }));
    const original = { at: 8, team: 'away' as const, shot: { ...shot, trail } };
    const replay = { ...original, at: 13, shot: { ...shot, trail, speedKmh: 7 } };
    expect(replayOf(original, replay, 1, 35)).toBe(true);
    expect(replayOf(original, { ...original, at: 12 }, 1, 35)).toBe(false);
    expect(replayOf(original, { ...replay, team: 'home' }, 1, 35)).toBe(false);
    expect(replayOf(original, { ...replay, at: 42 }, 1, 35)).toBe(false);
    expect(
      replayOf(original, { ...replay, shot: { ...replay.shot, trail: trail.slice(0, 3) } }, 1, 35),
    ).toBe(false);
  });

  it('requires a broadcast cut and the exact terminal observation for a short repeat', () => {
    const first = { at: 8, team: 'away' as const, shot };
    const repeat = { ...first, at: 12, shot: { ...shot, speedKmh: 7 } };
    expect(replayOf(first, repeat, 1, 35)).toBe(false);
    expect(replayOf(first, repeat, 1, 35, true)).toBe(true);
    expect(
      replayOf(first, { ...repeat, shot: { ...repeat.shot, to: point(54) } }, 1, 35, true),
    ).toBe(false);
  });

  it('matches a slower measured arrival even when no separate shot was recorded', () => {
    const rods = framePose(frame(2), 2).rods;
    const goal = (at: number, step: number) => ({
      at,
      team: 'away' as const,
      shot: null,
      rods,
      arrival: [285, 206, 125, 78, 35].map((x, i) => ({ p: point(x), t: at - (4 - i) * step })),
    });
    const first = goal(2, 1 / 60);
    expect(replayOf(first, goal(7, 1 / 30), 1, 35)).toBe(true);
    expect(replayOf(first, goal(7, 1 / 60), 1, 35)).toBe(false);
    const distinct = goal(7, 1 / 30);
    distinct.arrival[0]!.p.y += 45;
    expect(replayOf(first, distinct, 1, 35)).toBe(false);
  });

  it('only suppresses a late montage if the same observed rods and shot align', () => {
    const rods = framePose(frame(2), 2).rods;
    const original = { at: 8, team: 'away' as const, shot, rods };
    const repeat = { ...original, at: 165, shot: { ...shot, speedKmh: 7 } };
    expect(replayOf(original, repeat, 1, 35)).toBe(true);
    const changed = framePose(frame(166), 166).rods;
    changed[3]![0] += 15;
    expect(replayOf(original, { ...repeat, rods: changed }, 1, 35)).toBe(false);
    changed[3]![0] -= 15;
    changed[3]![1] = 0;
    expect(replayOf(original, { ...repeat, rods: changed }, 1, 35)).toBe(false);
    expect(
      replayOf(original, { ...repeat, shot: { ...repeat.shot, to: { x: 50, y: 389 } } }, 1, 35),
    ).toBe(false);
  });
});
