import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { ScoutingStore } from '../core/scouting-store';
import type { Calibration } from '../vision/calibration';
import type { GoalChapter } from './goal-chapters';
import { LivePage } from './live-page';
import { LiveTable } from './live-table';

function goal(at: number): GoalChapter {
  return {
    team: 'away',
    start: at - 4,
    at,
    confirmed: at + 0.2,
    end: at + 0.85,
    release: at - 0.15,
    poses: [],
    shot: null,
  };
}

describe('video player and 3D goal review', () => {
  it('refreshes a paused seek once the main scan catches up without restarting the preview on each batch', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ScoutingStore, useValue: { videoIds: () => [] } }],
    });
    const fixture = TestBed.createComponent(LivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'load').mockImplementation(() => {});
    const index = page['index'];
    const cancel = vi.fn();
    const preview = vi.spyOn(index, 'preview').mockReturnValue(cancel);
    const refresh = vi.fn();
    page['loop'].refreshStill = refresh;
    try {
      page['source'].set({ kind: 'file', file: new File([], 'play.mp4'), url: '' });
      page['paused'].set(true);
      page['frames'].time.set(42);
      index.status.set('scanning');
      fixture.detectChanges();
      index.frames.set(600);
      fixture.detectChanges();
      expect(preview).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      index.status.set('done');
      fixture.detectChanges();
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      page['source'].set(null);
      fixture.destroy();
    }
  });

  it('keeps reconstructed holds out of manual game statistics', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ScoutingStore, useValue: { videoIds: () => [] } }],
    });
    const fixture = TestBed.createComponent(LivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'load').mockImplementation(() => {});
    const add = vi.spyOn(page['game'], 'add').mockImplementation(() => {});
    try {
      page['source'].set({ kind: 'file', file: new File([], 'play.mp4'), url: '' });
      page['analysed'](
        {
          time: 12,
          rods: [],
          ball: null,
          tracked: { x: 590, y: 170 },
          goal: null,
          event: null,
          speed: 0,
          lanes: null,
          measured: null,
          positions: null,
          straightOpen: false,
          coveredBall: true,
          reconstructed: true,
        },
        12,
      );
      expect(add).toHaveBeenCalledWith(
        expect.objectContaining({ ball: null, tracked: null, coveredBall: false }),
        true,
      );
    } finally {
      page['source'].set(null);
      fixture.destroy();
    }
  });

  it('uses the same media seconds for playback, scrubbing, replay and the table at any playback rate', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ScoutingStore, useValue: { videoIds: () => [] } }],
    });
    // Inspect inputs on the 3D element without creating a graphics context.
    TestBed.overrideComponent(LivePage, {
      remove: { imports: [LiveTable] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const fixture = TestBed.createComponent(LivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const video = root.querySelector('video')!;
    let paused = true;
    Object.defineProperty(video, 'paused', { get: () => paused });
    vi.spyOn(video, 'play').mockImplementation(async () => {
      paused = false;
      video.dispatchEvent(new Event('play'));
    });
    vi.spyOn(video, 'pause').mockImplementation(() => {
      paused = true;
      video.dispatchEvent(new Event('pause'));
    });
    vi.spyOn(video, 'load').mockImplementation(() => {});
    const file = new File([], 'play.mp4');
    page['source'].set({ kind: 'file', file, url: '' });
    page['frames'].attach(video, 60);
    page['slowMotion'].set(4);
    page['calibration'].set({
      corners: [
        { x: 0, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
        { x: 1, y: 0 },
      ],
      homeColor: { r: 150, g: 204, b: 56 },
      awayColor: { r: 25, g: 26, b: 27 },
    });
    const first = goal(9.25),
      second = goal(47);
    page['index'].goals.set([first, second]);
    fixture.detectChanges();
    const click = (label: string) => {
      const button = Array.from(root.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === label,
      )!;
      button.click();
      fixture.detectChanges();
    };
    try {
      click('0,1×');
      root.querySelectorAll<HTMLButtonElement>('.chapters button')[1]!.click();
      fixture.detectChanges();
      expect(video.currentTime).toBe(second.start);
      expect(video.loop).toBe(false);
      click('Ganzer Spielzug');
      expect(video.currentTime).toBe(first.at);
      expect(video.playbackRate).toBe(0.1);
      expect(video.paused).toBe(false);
      const table = root.querySelector<HTMLElement & { goal: GoalChapter; clockRate: number }>(
        'app-live-table',
      )!;
      expect(table.goal.start).toBe(first.at);
      const review = table.goal;
      page['index'].goals.update((goals) => [...goals, goal(55)]);
      fixture.detectChanges();
      expect(table.goal).toBe(review);
      expect(table.clockRate).toBeCloseTo(0.1 / 4);
      const timeline = root.querySelector<HTMLInputElement>(
        '[aria-label="Position im Tor-Replay"]',
      )!;
      timeline.value = '12.71';
      timeline.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(video.paused).toBe(true);
      expect(video.currentTime).toBeCloseTo(12.71);
      expect(table.clockRate).toBe(0);
      click('0,25×');
      click('Weiter');
      expect(video.currentTime).toBeCloseTo(12.71);
      expect(video.playbackRate).toBe(0.25);
      expect(table.clockRate).toBeCloseTo(0.25 / 4);
      click('Von vorn');
      expect(video.currentTime).toBe(first.at);
      const globalTimeline = root.querySelector<HTMLInputElement>('.timeline')!;
      globalTimeline.value = '25.75';
      globalTimeline.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(video.currentTime).toBeCloseTo(25.75);
      expect(table.goal).toBe(review);
      expect(video.paused).toBe(false);
      video.currentTime = second.end;
      page['loop']['host'].frameShown();
      fixture.detectChanges();
      expect(video.paused).toBe(true);
      root.querySelector<HTMLButtonElement>('.transport .primary')!.click();
      fixture.detectChanges();
      expect(video.currentTime).toBe(first.at);
      expect(video.paused).toBe(false);
      click('Kurzreplay');
      expect(video.currentTime).toBe(second.start);
      root.querySelectorAll<HTMLButtonElement>('.chapters button')[0]!.click();
      fixture.detectChanges();
      click('Ganzer Spielzug');
      expect(video.currentTime).toBe(0);
      click('Zurück zum Video');
      expect(video.loop).toBe(true);
      expect(page['slowMotion']()).toBe(4);
      expect(video.playbackRate).toBe(0.25);
    } finally {
      page['source'].set(null);
      fixture.destroy();
    }
  });
});

describe('live source controls', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ScoutingStore, useValue: { videoIds: () => [] } }],
    });
    const fixture = TestBed.createComponent(LivePage);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const video = root.querySelector('video')!;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'load').mockImplementation(() => {});
    const press = (key: string, options: KeyboardEventInit = {}, target: EventTarget = document) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }),
      );
    return { root, fixture, page: fixture.componentInstance, press };
  }

  it('offers all five sources on standby and collapses the list when choosing a video', () => {
    const { root, fixture } = setup();
    const toggle = root.querySelector<HTMLButtonElement>('.change-source')!;
    const options = root.querySelector('#source-options')!;
    const picker = vi.spyOn(
      root.querySelector<HTMLInputElement>('input[accept="video/*"]')!,
      'click',
    );
    expect(toggle.getAttribute('aria-controls')).toBe(options.id);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(options.classList.contains('expanded')).toBe(true);
    expect(options.querySelectorAll('button')).toHaveLength(5);

    options.querySelector<HTMLButtonElement>('[aria-keyshortcuts="2"]')!.click();
    fixture.detectChanges();
    expect(picker).toHaveBeenCalledOnce();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(options.classList.contains('expanded')).toBe(false);
    fixture.destroy();
  });

  it('returns focus on Escape and dismisses the source list on an outside click', () => {
    const { root, fixture, press } = setup();
    const toggle = root.querySelector<HTMLButtonElement>('.change-source')!;
    toggle.click();
    fixture.detectChanges();
    const option = root.querySelector<HTMLButtonElement>('#source-options button')!;
    option.focus();
    press('Escape', {}, option);
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);

    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.body.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fixture.destroy();
  });

  it('uses the same file picker for a shortcut and the source button and protects an active source', () => {
    const { root, fixture, page, press } = setup();
    const picker = vi.spyOn(
      root.querySelector<HTMLInputElement>('input[accept="video/*"]')!,
      'click',
    );
    root.querySelector<HTMLButtonElement>('[aria-keyshortcuts="2"]')!.click();
    press('2');
    expect(picker).toHaveBeenCalledTimes(2);
    press('2', { ctrlKey: true });
    press('2', { altKey: true });
    press('2', { repeat: true });
    press('2', { isComposing: true });
    page['shortcuts'].set(false);
    press('2');
    page['shortcuts'].set(true);
    page['source'].set({ kind: 'file', url: '', file: new File([], 'play.webm') });
    press('2');
    expect(picker).toHaveBeenCalledTimes(2);
    page['source'].set(null);
    fixture.destroy();
  });

  it('leaves text entry, dialogs, and native control keys alone', () => {
    const { root, fixture, page, press } = setup();
    const guide = root.querySelector('dialog')!;
    // jsdom does not implement native modal dialogs.
    const show = vi.fn(() => guide.setAttribute('open', ''));
    guide.showModal = show;
    press('?');
    press('5');
    expect(show).toHaveBeenCalledOnce();
    expect(page['streamOpen']()).toBe(false);
    guide.removeAttribute('open');
    press('5');
    fixture.detectChanges();
    const url = root.querySelector('input[type="url"]')!;
    const stream = root.querySelector('[aria-controls="stream-options"]');
    expect(press('?', {}, url)).toBe(true);
    expect(show).toHaveBeenCalledOnce();
    press('Escape', {}, url);
    expect(document.activeElement).toBe(stream);
    expect(page['streamOpen']()).toBe(false);
    page['source'].set({ kind: 'file', url: '', file: new File([], 'play.webm') });
    expect(press(' ', {}, root.querySelector('summary')!)).toBe(true);
    expect(press('ArrowRight', {}, root.querySelector('input[type="range"]')!)).toBe(true);
    expect(press('ArrowLeft', { altKey: true })).toBe(true);
    page['source'].set(null);
    fixture.destroy();
  });

  it('forgets the table on the cover of a player, and goes on looking after a picture without one', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ScoutingStore, useValue: { videoIds: () => [] } }],
    });
    const fixture = TestBed.createComponent(LivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'load').mockImplementation(() => {});
    vi.spyOn(page['loop'], 'start').mockReturnValue(() => {});
    let shown = 0;
    page['grabFrame'] = () =>
      ({ data: new Uint8ClampedArray(8).fill(shown), width: 2, height: 1 }) as ImageData;
    const color = { r: 200, g: 20, b: 20 };
    const cover = {
      corners: [
        { x: 0.2, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.8, y: 0.8 },
        { x: 0.2, y: 0.8 },
      ],
      homeColor: color,
      awayColor: color,
    } satisfies Calibration;
    vi.spyOn(page['analysis'], 'locate').mockImplementation(async () =>
      shown === 7 ? { state: 'found', calibration: cover } : { state: 'none' },
    );
    try {
      const player = document.createElement('div');
      page['source'].set({ kind: 'stream', stream: null, player, controller: new AbortController() });
      page['paused'].set(false);
      page['videoSize'].set({ width: 16, height: 9 });
      const known: boolean[] = [];
      for (shown of [0, 7, 7, 9, 7, 7, 20, 21, 22, 23, 24, 25]) {
        page['nextTableCheck'] = 0;
        page['onTimeUpdate']();
        await new Promise((resolve) => setTimeout(resolve));
        known.push(!!page['calibration']());
      }
      expect(known.indexOf(true)).toBe(1);
      expect(known.lastIndexOf(true)).toBe(known.length - 2);

      // Another table starts with a new page. A guess stays behind.
      const next = { startStream: vi.fn(), calibration: { set: vi.fn() } };
      for (const guess of [true, false]) {
        page['source'].set({ kind: 'stream', stream: null, controller: new AbortController() });
        page['calibration'].set(cover);
        page['unsavedCalibration'].set(guess);
        page['sourceOpener']()(next as never);
        expect(next.calibration.set).toHaveBeenLastCalledWith(guess ? null : cover);
      }

      page['unsavedCalibration'].set(true);
      await page['detectTable']();
      expect(page['calibration']()).toBeNull();
      expect(page['searching']()).toBe(true);
      expect(page['error']()).toBeNull();

      page['calibration'].set(cover);
      page['unsavedCalibration'].set(false);
      await page['detectTable']();
      expect(page['calibration']()).not.toBeNull();
      expect(page['error']()).toContain('Kein Tisch im Bild erkannt');
    } finally {
      page['source'].set(null);
      fixture.destroy();
    }
  });

  it('offers recovery after the camera permission was refused', async () => {
    const { root, fixture, page } = setup();
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')),
      },
    });
    try {
      await page['startCamera']();
      fixture.detectChanges();
      expect(root.querySelector('[role=alert]')!.textContent).toContain('Website-Einstellungen');
      expect(root.querySelector<HTMLButtonElement>('[aria-keyshortcuts="1"]')!.disabled).toBe(
        false,
      );
      root.querySelector<HTMLButtonElement>('[aria-label="Meldung schließen"]')!.click();
      fixture.detectChanges();
      expect(root.querySelector('[role=alert]')).toBeNull();
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaDevices', original);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      fixture.destroy();
    }
  });
});
