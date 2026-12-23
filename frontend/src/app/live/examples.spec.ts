import {HttpClient} from '@angular/common/http';
import {TestBed} from '@angular/core/testing';
import {of, throwError, type Observable} from 'rxjs';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {TABLE, tableForStyle, TORNADO, GARLANDO} from '../vision/active-table';
import {AuthStore} from '../core/auth';
import {EXAMPLES, exampleFrom, ExampleLibrary, initialStyle} from './examples';
import type {GoalChapter, Pose, ScanMessage, ScanRequest} from './goal-chapters';
import {VideoIndex} from './video-index';

describe('local examples', () => {
  it('only accepts catalogue ids and supported table choices', () => {
    expect(new Set(EXAMPLES.map(({id}) => id)).size).toBe(EXAMPLES.length);
    expect(exampleFrom('?example=../test')).toBeUndefined();
    expect(initialStyle('?table=constructor')).toBe('leonhart');
    expect(initialStyle('?example=tor&table=classic')).toBe('leonhart');
    expect(tableForStyle(initialStyle('?example=tor'))).toBe(TORNADO);
    expect(tableForStyle(initialStyle('?example=tor&table=garlando'))).toBe(GARLANDO);
    expect(initialStyle('')).toBe('leonhart');
  });
});

describe('example library', () => {
  const load = (user: object | null, answer: Observable<unknown>) => {
    const get = vi.fn(() => answer);
    TestBed.configureTestingModule({
      providers: [
        {provide: AuthStore, useValue: {user: () => user}},
        {provide: HttpClient, useValue: {get}},
      ],
    });
    return {items: TestBed.inject(ExampleLibrary).load(), get};
  };
  // No example server on this computer.
  beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError())));
  afterEach(() => vi.unstubAllGlobals());

  it('offers the recordings from Nextcloud after signing in', async () => {
    const video = '/api/examples/tor.mp4?signature=1';
    const examples = [
      {id: 'tor', bytes: 9, video, calibration: null},
      {id: 'unknown', bytes: 9, video, calibration: null},
    ];
    const [item, ...rest] = await load({id: 1}, of({examples})).items;
    expect(rest).toEqual([]);
    expect(item).toMatchObject({title: 'Tornado · Spredeman / Moore', youtube: 'vNVKCG_mbvc'});
    expect(item!.video).toBe(location.origin + video);
  });

  it('stays empty without an account or without a connection', async () => {
    const {items, get} = load(null, of({examples: []}));
    expect(await items).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect(await load({id: 1}, throwError(() => new Error())).items).toEqual([]);
  });
});

describe('example video pre-analysis', () => {
  const request: ScanRequest = {
    file: 'http://localhost/examples/test.mp4',
    profile: TABLE,
    calibration: {corners: []},
    width: 480,
    height: 270,
    factor: 1,
  };
  const pose: Pose = {
    time: 12,
    ball: {x: 340, y: 210},
    pin: false,
    rods: TABLE.rods.map((r) => [r.figures[0]!, 1, 0]),
  };
  const workers: MockWorker[] = [];
  class MockWorker {
    onmessage!: (message: {data: ScanMessage}) => void;
    onerror!: () => void;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
    send(data: ScanMessage) {
      this.onmessage({data});
    }
  }

  function busySlots() {
    const slots: {signal: AbortSignal; grant: () => Promise<void>}[] = [];
    vi.stubGlobal('navigator', {
      locks: {
        request(
          _name: string,
          {signal}: {signal: AbortSignal},
          grant: () => Promise<void> | undefined,
        ) {
          return new Promise<void>((resolve, reject) => {
            const abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort);
            slots.push({
              signal,
              grant: async () => {
                signal.removeEventListener('abort', abort);
                await grant();
                resolve();
              },
            });
          });
        },
      },
    });
    return slots;
  }

  let index: VideoIndex;
  beforeEach(() => {
    vi.stubGlobal('Worker', MockWorker);
    vi.stubGlobal('VideoDecoder', class {});
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('navigator', {});
    index = new VideoIndex();
  });
  afterEach(() => {
    index.reset();
    workers.length = 0;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('starts before playback even when the browser has no Web Locks API', () => {
    index.start(request);
    expect(index.status()).toBe('scanning');
    expect(workers[0]!.postMessage).toHaveBeenCalledWith(request);
  });

  it('starts just once when the browser denies access to all locks', async () => {
    vi.stubGlobal('navigator', {locks: {request: () => Promise.reject(new Error('denied'))}});
    index.start(request);
    await Promise.resolve();
    expect(index.status()).toBe('scanning');
    expect(workers).toHaveLength(1);
  });

  it('accepts the first available slot and releases it on completion', async () => {
    const slots = busySlots();
    index.start(request);
    expect(index.status()).toBe('queued');
    expect(workers).toHaveLength(0);
    const released = slots[1]!.grant();
    expect(slots[0]!.signal.aborted).toBe(true);
    slots[0]!.grant();
    expect(workers).toHaveLength(1);
    expect(index.status()).toBe('scanning');
    workers[0]!.send({type: 'done', frames: 500, teams: index.snapshot()!});
    await released;
    expect(index.status()).toBe('done');
    expect(index.frames()).toBe(500);
  });

  it('allows a bounded seek preview while queued and prioritises playback without a second scan', () => {
    vi.useFakeTimers();
    const slots = busySlots();
    index.start(request);
    const refresh = vi.fn();
    const stop = index.preview(12, refresh);
    vi.advanceTimersByTime(200);
    expect(workers[0]!.postMessage).toHaveBeenCalledWith({...request, previewAt: 12});
    workers[0]!.send({type: 'preview', poses: [pose]});
    expect(refresh).toHaveBeenCalledOnce();
    expect(index.sample(12)?.ball).toEqual(pose.ball);
    expect(index.status()).toBe('queued');
    expect(index.frames()).toBe(0);
    stop();

    index.resume();
    expect(index.status()).toBe('scanning');
    expect(workers[1]!.postMessage).toHaveBeenCalledWith(request);
    expect(slots[0]!.signal.aborted).toBe(true);
    slots[0]!.grant();
    expect(workers).toHaveLength(2);
  });

  it('retains the decoder, progress, replay poses and goals over a pause', async () => {
    const slots = busySlots();
    index.start(request);
    const released = slots[0]!.grant();
    const worker = workers[0]!;
    const goal: GoalChapter = {
      team: 'home',
      start: 8,
      release: 11,
      at: 12,
      confirmed: 12.4,
      end: 13,
      shot: null,
      poses: [pose],
    };
    worker.send({type: 'goal', goal});
    worker.send({type: 'progress', time: 13, frames: 390, poses: [pose]});
    index.pause();
    await released;
    expect(worker.postMessage).toHaveBeenLastCalledWith({control: 'pause'});
    expect(index.status()).toBe('paused');
    expect(index.progress()).toBe(13);
    index.resume();
    expect(index.status()).toBe('scanning');
    expect(worker.postMessage).toHaveBeenLastCalledWith({control: 'resume'});
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    expect(index.frames()).toBe(390);
    expect(index.pose(12)?.ball).toEqual(pose.ball);
    expect(index.goals()).toEqual([goal]);
    worker.send({type: 'progress', time: 14, frames: 420});
    expect(index.progress()).toBe(14);
  });

  it('ignores late grants and cancellation errors after resetting a queued example', async () => {
    const slots = busySlots();
    index.start(request);
    index.reset();
    await Promise.resolve();
    for (const slot of slots) {
      expect(slot.signal.aborted).toBe(true);
      slot.grant();
    }
    expect(index.status()).toBe('idle');
    expect(workers).toHaveLength(0);
  });

  it('can pause in the queue before any decoder has started', async () => {
    const slots = busySlots();
    index.start(request);
    index.pause();
    await slots[0]!.grant();
    expect(index.status()).toBe('paused');
    expect(workers).toHaveLength(0);
    index.resume();
    expect(index.status()).toBe('scanning');
    expect(workers[0]!.postMessage).toHaveBeenCalledWith(request);
  });

  it('can retry a failed scan and ignores messages from the old worker', () => {
    index.start(request);
    workers[0]!.onerror();
    expect(index.status()).toBe('playback');
    expect(index.retryable).toBe(true);
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
    index.retry();
    expect(workers[1]!.postMessage).toHaveBeenCalledWith(request);
    workers[0]!.send({type: 'unavailable'});
    expect(index.status()).toBe('scanning');
  });
});
