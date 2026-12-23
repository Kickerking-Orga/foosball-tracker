import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {provideRouter} from '@angular/router';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {TABLE, TORNADO} from '../vision/active-table';
import {ScoutingStore} from '../core/scouting-store';
import type {TrainingSession} from '../training/training';
import {EXAMPLES} from './examples';
import {LiveHost} from './live-host';
import {LivePage} from './live-page';
import {TABLE_STYLES} from './table-styles';
import {MistralError} from './mistral';
import {TableReader} from './table-reader';

const TORNADO_EXAMPLE = {
  ...EXAMPLES.find(({id}) => id === 'tor')!,
  video: '/examples/tor.mp4',
  calibration: null,
};

afterEach(() => vi.restoreAllMocks());

function host() {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  TestBed.configureTestingModule({
    providers: [provideRouter([]), {provide: ScoutingStore, useValue: {videoIds: () => []}}],
  });
  const fixture = TestBed.createComponent(LiveHost);
  const page = () => {
    fixture.detectChanges();
    return fixture.debugElement.query(By.directive(LivePage)).componentInstance as LivePage;
  };
  return {fixture, page};
}

it('gives the simulator and the analysis the figures of the chosen table', async () => {
  const {fixture, page} = host();
  const figures = () => page()['profile'].rods.map((rod) => rod.figures.length);
  const first = page();
  expect(figures()).toEqual([1, 2, 3, 5, 5, 3, 2, 1]);

  first['changeTable']('leonhart');
  expect(page()).toBe(first);
  expect(first['materials']()).toEqual(TABLE_STYLES.leonhart);

  // The name in table-config.ts is free to choose.
  const {name} = TABLE;
  TABLE.name = TORNADO.name;
  first['changeTable']('tornado');
  const tornado = page();
  expect(tornado).not.toBe(first);
  expect(figures()).toEqual([3, 2, 3, 5, 5, 3, 2, 3]);
  expect(tornado['materials']()).toEqual(TABLE_STYLES.tornado);
  TABLE.name = name;

  // A running series keeps the table it was started on.
  tornado['practice'].session.set({} as TrainingSession);
  tornado['changeTable']('garlando');
  expect(tornado['choice'].style()).toBe('tornado');
  expect(tornado['notice']()?.text).toContain('Beende zuerst die Aufnahme');
  tornado['practice'].session.set(null);

  // An example goes on with the same speed and view.
  tornado['openExample'](TORNADO_EXAMPLE);
  tornado['slowMotion'].set(2);
  tornado['playbackRate'].set(0.5);
  tornado['compare'].set(false);
  tornado['changeTable']('garlando');
  const garlando = page();
  await fixture.whenStable();
  expect(garlando['selectedExample']()?.id).toBe('tor');
  expect(garlando['slowMotion']()).toBe(2);
  expect(garlando['playbackRate']()).toBe(0.5);
  const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
  expect(video.playbackRate).toBe(0.5);
  expect(garlando['compare']()).toBe(false);
});

describe('table read by a vision model', () => {
  const nothing = {field: null, rodEnds: null, sideways: false, figures: null, ball: null};
  const square = [
    {x: 0.3, y: 0.1},
    {x: 0.3, y: 0.9},
    {x: 0.7, y: 0.9},
    {x: 0.7, y: 0.1},
  ];
  const saved = {corners: square, homeColor: {r: 1, g: 2, b: 3}, awayColor: {r: 4, g: 5, b: 6}};
  const blank = () => ({data: new Uint8ClampedArray(64 * 36 * 4), width: 64, height: 36});
  const example = TORNADO_EXAMPLE;

  afterEach(() => localStorage.clear());

  it('switches to the make and opens the same source with the new position', async () => {
    localStorage.setItem(
      'foosball.videoCalibrations',
      JSON.stringify({'example|tor.mp4': {calibration: saved, usedAt: 1}}),
    );
    const {fixture, page} = host();
    const first = page();
    first['changeTable']('leonhart');
    first['openExample'](example);
    const read = {...saved, corners: square.map(({x, y}) => ({x: x + 0.05, y}))};
    first['changeTable']('tornado', read);
    const tornado = page();
    expect(tornado).not.toBe(first);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('video').dispatchEvent(new Event('seeked'));
    expect(tornado['calibration']()!.corners).toEqual(read.corners);
    // The saved one is still there, and stays the saved one until the user decides.
    expect(tornado['originalCalibration']()!.corners).toEqual(square);
    expect(tornado['unsavedCalibration']()).toBe(true);
    tornado['restoreCalibration']();
    expect(tornado['calibration']()!.corners).toEqual(square);
  });

  it('chooses the make even if the position is not clear, and reports a refused key', async () => {
    const {page} = host();
    const first = page();
    const reader = TestBed.inject(TableReader);
    first['openExample'](example);
    first['grabFrame'] = () => blank() as ImageData;
    const read = vi.spyOn(reader, 'read').mockRejectedValueOnce(new MistralError('Key falsch'));
    await first['recognizeTable']();
    expect(first['error']()).toBe('Key falsch');
    expect(first['recognizing']()).toBe(false);

    read.mockResolvedValue({...nothing, brand: 'garlando'});
    await first['recognizeTable']();
    expect(first['notice']()!.text).toContain('Garlando erkannt. Das Spielfeld war nicht genau');
    const garlando = page();
    expect(garlando).not.toBe(first);
    expect(garlando['choice'].style()).toBe('garlando');
    expect(garlando['notice']()!.text).toContain('Garlando erkannt');
  });

  it('asks the model for a new source only if the user allowed it, and never twice', async () => {
    vi.useFakeTimers();
    try {
      const {page} = host();
      const live = page();
      const reader = TestBed.inject(TableReader);
      const read = vi.spyOn(reader, 'read').mockResolvedValue({...nothing, brand: 'other'});
      live['grabFrame'] = () => blank() as ImageData;
      const open = async () => {
        const done = live['calibrateAutomatically'](null);
        await vi.runAllTimersAsync();
        await done;
      };
      await open();
      reader.settings.set({key: 'k', model: 'm', automatic: false});
      await open();
      expect(read).not.toHaveBeenCalled();
      reader.settings.set({key: 'k', model: 'm', automatic: true});
      await open();
      expect(read).toHaveBeenCalledTimes(1);
      live['reopened'] = {calibration: null};
      await open();
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
