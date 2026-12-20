import {CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {describe, expect, it, vi} from 'vitest';
import {ScoutingStore} from '../core/scouting-store';
import type {GoalChapter} from './goal-chapters';
import {LivePage} from './live-page';
import {LiveTable} from './live-table';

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
      providers: [provideRouter([]), {provide: ScoutingStore, useValue: {videoIds: () => []}}],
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
      page['source'].set({kind: 'file', file: new File([], 'play.mp4'), url: ''});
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
      providers: [provideRouter([]), {provide: ScoutingStore, useValue: {videoIds: () => []}}],
    });
    const fixture = TestBed.createComponent(LivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'load').mockImplementation(() => {});
    const add = vi.spyOn(page['game'], 'add').mockImplementation(() => {});
    try {
      page['source'].set({kind: 'file', file: new File([], 'play.mp4'), url: ''});
      page['analysed'](
        {
          time: 12,
          rods: [],
          ball: null,
          tracked: {x: 590, y: 170},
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
        expect.objectContaining({ball: null, tracked: null, coveredBall: false}),
        true,
      );
    } finally {
      page['source'].set(null);
      fixture.destroy();
    }
  });

  it('uses the same media seconds for playback, scrubbing, replay and the table at any playback rate', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), {provide: ScoutingStore, useValue: {videoIds: () => []}}],
    });
    // Inspect inputs on the 3D element without creating a graphics context.
    TestBed.overrideComponent(LivePage, {
      remove: {imports: [LiveTable]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(LivePage);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const video = root.querySelector('video')!;
    let paused = true;
    Object.defineProperty(video, 'paused', {get: () => paused});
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
    page['source'].set({kind: 'file', file, url: ''});
    page['frames'].attach(video, 60);
    page['slowMotion'].set(4);
    page['calibration'].set({
      corners: [
        {x: 0, y: 0},
        {x: 0, y: 1},
        {x: 1, y: 1},
        {x: 1, y: 0},
      ],
      homeColor: {r: 150, g: 204, b: 56},
      awayColor: {r: 25, g: 26, b: 27},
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
      const table = root.querySelector<HTMLElement & {goal: GoalChapter; clockRate: number}>(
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
