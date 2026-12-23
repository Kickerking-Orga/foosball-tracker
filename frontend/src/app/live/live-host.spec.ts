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
import {TABLE_STYLES, type TableStyle} from './table-styles';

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

it('takes over the recognised table once and leaves the choice of the user alone', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const {fixture, page} = host();
  const recognise = (style: TableStyle) => {
    page()['styleSuggestion'].set(style);
    page()['adoptTable']();
    return page();
  };
  page()['changeTable']('leonhart');
  page()['openExample'](TORNADO_EXAMPLE);
  page()['practice'].session.set({} as TrainingSession);
  expect(recognise('bonzini')['choice'].style()).toBe('leonhart');
  page()['practice'].session.set(null);

  const bonzini = recognise('bonzini');
  await fixture.whenStable();
  expect(bonzini['choice'].style()).toBe('bonzini');
  expect(bonzini['selectedExample']()?.id).toBe('tor');
  fixture.detectChanges();
  const hint = () => fixture.nativeElement.querySelector('.hint[role=status]') as HTMLElement;
  expect(hint().textContent).toContain('Bonzini-Tisch erkannt');

  hint().querySelector('button')!.click();
  await fixture.whenStable();
  expect(recognise('bonzini')['choice'].style()).toBe('leonhart');
  fixture.detectChanges();
  expect(hint().textContent).toContain('Auf Bonzini umstellen');

  // Another video may show another table.
  page()['openExample'](TORNADO_EXAMPLE);
  expect(recognise('tornado')['choice'].style()).toBe('tornado');
});
