import { convertToParamMap } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scouting, type PassRecord } from '../vision/scouting';
import { TABLE } from '../vision/active-table';
import type { FrameResult } from '../vision/frame-analyzer';
import { nearestRod } from '../vision/table';
import {
  attemptsFor,
  coach,
  comparison,
  configOf,
  reconcile,
  recordingRate,
  summary,
  targetAt,
  type TrainingSession,
  type TrainingView,
} from './training';
import { preset } from './training-setup';
import { TrainingRun } from './training-run';
import { localGermanVoice, TargetVoice } from './target-voice';

const session: TrainingSession = {
  id: 's',
  team: 'home',
  drill: '5-3',
  target: 'near',
  playerId: 'p',
  partnerId: null,
  date: '2026-03-16',
  table: 'Test',
  start: 0,
  duration: 20,
  attempts: [],
  defence: 'none',
  source: 'file',
  comment: '',
  count: 10,
  hasVideo: false,
  scanned: true,
};
const pass: PassRecord = {
  time: 1,
  line: 'straight',
  zone: 'middle',
  from: 'middle',
  success: true,
};
const empty = () => new Scouting(TABLE, 'home').snapshot();

describe('Training on the measured media clock', () => {
  it('distinguishes confirmed, unobserved, blocked, returned and intercepted balls', () => {
    const attempts = attemptsFor(
      {
        ...empty(),
        passes: [
          pass,
          { ...pass, time: 2, success: false, outcome: 'blocked' },
          { ...pass, time: 3, success: false, outcome: 'recovered' },
          { ...pass, time: 4, success: false, outcome: 'intercepted', returnedFromAttack: true },
          { ...pass, time: 5, success: false, outcome: 'intercepted' },
          { ...pass, time: 6, inferred: true },
          { ...pass, time: 7, outcome: 'unseen' },
          { ...pass, time: 8, fromRod: 'defense' },
        ],
      },
      session,
      4,
    );
    expect(attempts.map((a) => a.result)).toEqual([
      'received',
      'blocked',
      'recovered',
      'bounced',
      'intercepted',
      'unknown',
      'unknown',
    ]);
    expect(attempts.map((a) => a.time)).toEqual([4, 8, 12, 16, 20, 24, 28]);
    expect(summary(attempts)).toEqual({ known: 5, total: 7, success: 1, unknown: 2, rate: 20 });
    expect(coach({ ...session, attempts })).toContain('Innenbahn');
  });
  it('leaves the rate empty when the video has no evidence', () => {
    expect(summary([]).rate).toBeNull();
    expect(summary([{ time: 0, result: 'unknown' }]).rate).toBeNull();
  });
  it('uses the prescribed target only within a drill', () => {
    const data = {
      ...empty(),
      passes: [
        { ...pass, fromRod: 'defense', targetRod: 'midfield' },
        { ...pass, time: 3, fromRod: 'defense', targetRod: 'attack' },
        {
          ...pass,
          time: 4,
          fromRod: 'defense',
          targetRod: 'midfield',
          success: false,
          outcome: 'blocked',
        },
      ] as PassRecord[],
    };
    const config = { ...session, drill: '2-3' as const };
    expect(attemptsFor(data, config).map((a) => a.result)).toEqual([
      'missed',
      'received',
      'blocked',
    ]);
    expect(attemptsFor(data, config, 1, false).map((a) => a.result)).toEqual(['received']);
  });
  it('makes a single conversion into the shooter perspective and counts goals separately', () => {
    const data = empty();
    const shot = {
      time: 1,
      zone: 'far',
      line: 'angled',
      setup: 'stand',
      speedKmh: 20,
      scored: false,
      pinned: false,
    } as const;
    data.shots = [
      shot,
      { ...shot, time: 2, zone: 'near', scored: true },
      { ...shot, time: 3, role: 'defense' },
    ];
    for (const team of ['away', 'home'] as const) {
      const attempts = attemptsFor({ ...data, team }, { ...session, team, drill: 'shot' }, 2);
      expect(attempts).toMatchObject([
        { time: 2, result: 'hit', zone: 'near', goal: false },
        { time: 4, result: 'missed', zone: 'far', goal: true },
      ]);
    }
  });
  it('keeps scan evidence once and flags live-only observations for review', () => {
    const attempts = reconcile(
      [
        { time: 1, result: 'received' },
        { time: 4, result: 'missed' },
      ],
      [
        { time: 0.98, result: 'blocked' },
        { time: 7, result: 'received' },
      ],
    );
    expect(attempts.map((a) => a.result)).toEqual(['blocked', 'unknown', 'received']);
    expect(summary(attempts).rate).toBe(50);
  });
  it('accepts known plan presets without treating arbitrary query values as drills', () => {
    expect(
      preset(
        convertToParamMap({
          drill: '2-3',
          team: 'away',
          defence: 'active',
          count: 20,
          target: 'far',
        }),
      ),
    ).toEqual({ drill: '2-3', team: 'away', defence: 'active', count: 20, target: 'far' });
    expect(
      preset(
        convertToParamMap({
          drill: 'constructor',
          team: 'red',
          count: -3,
          target: 'foo',
          defence: '__proto__',
        }),
      ),
    ).toEqual({});
  });
});

function frame(time: number, x: number, y: number, speed = 0): FrameResult {
  return {
    time,
    ball: { x, y },
    tracked: { x, y },
    speed,
    rods: [],
    lanes: { rod: nearestRod(TABLE, x)!, lanes: [] },
    measured: null,
    positions: null,
    straightOpen: false,
    event: null,
    goal: null,
  };
}

describe('Pass practice', () => {
  it('detects an uncaught ball travelling beyond the last foot in a prescribed exercise only', () => {
    for (const training of [true, false]) {
      const observer = new Scouting(TABLE, 'home', training);
      for (const row of [
        frame(0, 480, 250),
        frame(0.16, 480, 250),
        frame(0.2, 537, 250, 900),
        frame(0.24, 654, 250, 3000),
        frame(0.28, 768, 250, 2700),
        frame(0.32, 895, 250, 2800),
        { ...frame(0.48, 1070, 250, 2000), goal: 'home' as const },
      ])
        observer.add(row);
      expect(observer.snapshot().passes.map((p) => p.outcome)).toEqual(training ? ['missed'] : []);
    }
  });
  it('classifies a measured wall reversal, not a directional change in the open field', () => {
    for (const shift of [0, 130]) {
      const observer = new Scouting(TABLE, 'away', true);
      for (const row of [
        frame(0.18, 606, 155 + shift),
        frame(0.3, 606, 155 + shift),
        frame(0.33, 530, 99 + shift, 1200),
        frame(0.36, 435, 23 + shift, 2700),
        frame(0.39, 365, 80 + shift, 2300),
        frame(0.45, 326, 115 + shift),
        frame(0.55, 326, 115 + shift),
        frame(0.64, 326, 115 + shift),
      ])
        observer.add(row);
      const passes = observer.snapshot().passes;
      expect(passes).toHaveLength(1);
      expect(passes[0]?.line === 'bank').toBe(shift === 0);
    }
  });
});

describe('Random target practice', () => {
  const series: TrainingSession = {
    ...session,
    drill: 'shot',
    randomTargets: true,
    source: 'camera',
    cues: [
      { time: 0, target: 'near' },
      { time: 1.1, target: 'far' },
      { time: 1.6, target: 'middle' },
    ],
  };
  const shot = {
    time: 1,
    zone: 'far',
    line: 'angled',
    setup: 'stand',
    speedKmh: 20,
    scored: false,
    pinned: false,
  } as const;
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses the cue on screen at release and never carries an old timeline into a new series', () => {
    const data = {
      ...empty(),
      shots: [
        shot,
        { ...shot, time: 1.6, scored: true },
        { ...shot, time: 3, zone: 'middle' as const },
      ],
    };
    expect(targetAt(series.cues, -1)).toBeUndefined();
    expect(targetAt(series.cues, 1.1)).toBe('far');
    const attempts = attemptsFor(data, series);
    expect(attempts).toMatchObject([
      { target: 'near', result: 'hit', goal: false },
      { target: 'middle', result: 'missed', goal: true },
      { target: 'middle', result: 'hit' },
    ]);
    expect(coach({ ...series, attempts })).toContain('„Mitte“');
    expect(comparison(attempts)?.success.number).toBe(3);
    const repeat = configOf(series);
    expect(repeat.randomTargets).toBe(true);
    expect(repeat).not.toHaveProperty('cues');
    expect(summary(attemptsFor(data, repeat)).known).toBe(0);
    expect(summary(attemptsFor(data, series, 1, false)).known).toBe(0);
    expect(configOf({ ...repeat, drill: '5-3' })).not.toHaveProperty('randomTargets');
  });

  it('keeps the original call when rescan shifts the release beyond the next cue', () => {
    const live = attemptsFor({ ...empty(), shots: [shot, { ...shot, time: 4 }] }, series);
    const scan = attemptsFor(
      {
        ...empty(),
        shots: [
          { ...shot, time: 1.15, scored: true },
          { ...shot, time: 2 },
        ],
      },
      series,
    );
    expect(reconcile(live, scan)).toMatchObject([
      { time: 1.15, target: 'near', result: 'hit', goal: true },
      { time: 2, target: 'middle', result: 'missed' },
      { time: 4, target: 'middle', result: 'unknown' },
    ]);
  });

  it('changes the cue once per live attack, tolerating late detections after a manual advance', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const run = new TrainingRun();
    vi.spyOn(run.capture, 'start').mockReturnValue(true);
    vi.spyOn(run.capture, 'stop').mockResolvedValue(null);
    run.capture.started = 10;
    run.start(
      series,
      'camera',
      { profile: TABLE } as TrainingView,
      document.createElement('video'),
      false,
      () => {},
    );
    expect(run.session()!.cues).toHaveLength(1);
    const first = run.cue()!.target;
    const rod = TABLE.rods.find((r) => r.team === 'home' && r.role === 'attack')!;
    const observeShot = (time: number) =>
      run.observe({
        ...frame(time + 0.1, rod.x, 330),
        event: {
          time,
          rod,
          kind: 'shot',
          speedKmh: 40,
          bank: false,
          from: { x: rod.x, y: 330 },
          to: { x: 1170, y: 330 },
        },
      });
    now.mockReturnValue(11_200);
    observeShot(11);
    expect(run.session()!.attempts[0].target).toBe(first);
    expect(run.cue()!.target).not.toEqual(first);
    expect(run.cue()!.time).toBeCloseTo(1.2);
    const second = run.cue()!.target;
    now.mockReturnValue(12_050);
    run.nextTarget();
    now.mockReturnValue(12_200);
    observeShot(12);
    run.observe(frame(12.5, rod.x, 330));
    expect(run.session()!.attempts[1].target).toBe(second);
    expect(run.session()!.cues).toHaveLength(3);
    await run.stop();
    run.nextTarget();
    expect(run.session()!.cues).toHaveLength(3);
    run.dispose();
  });

  it('speaks only with a local German voice and falls back on a failed or cancelled call', () => {
    const local = { lang: 'de-AT', localService: true };
    const remote = { lang: 'de-DE', localService: false };
    const speech = { getVoices: vi.fn(() => [remote]), speak: vi.fn(), cancel: vi.fn() };
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        constructor(public text: string) {}
      },
    );
    vi.stubGlobal('speechSynthesis', speech);
    expect(localGermanVoice()).toBeNull();
    speech.getVoices.mockReturnValue([remote, local]);
    const voice = new TargetVoice(localGermanVoice()!);
    voice.say('middle');
    expect(speech.speak.mock.calls[0][0]).toMatchObject({
      text: 'Mitte',
      lang: 'de-AT',
      voice: local,
    });
    voice.say('near');
    expect(speech.cancel).toHaveBeenCalledOnce();
    speech.speak.mock.calls[0][0].onerror();
    expect(voice.failed()).toBe(false);
    speech.speak.mock.calls[1][0].onerror();
    expect(voice.failed()).toBe(true);
    voice.say('middle');
    speech.cancel.mockImplementation(() => {
      throw new Error('Cancel unavailable');
    });
    expect(() => voice.stop()).not.toThrow();
    expect(voice.failed()).toBe(true);
    speech.speak.mockImplementation(() => {
      throw new Error('Audio unavailable');
    });
    expect(() => voice.say('far')).not.toThrow();
    expect(voice.failed()).toBe(true);
  });
});

it('measures recorded images per second only for a complete rescan of a live series', () => {
  const recorded = { ...session, source: 'camera' as const, recordedFrames: 360 };
  expect(recordingRate(recorded)).toBe(18);
  expect(recordingRate({ ...recorded, scanned: false })).toBeNull();
  expect(recordingRate({ ...recorded, duration: 0 })).toBeNull();
  expect(recordingRate({ ...recorded, source: 'file' })).toBeNull();
});
