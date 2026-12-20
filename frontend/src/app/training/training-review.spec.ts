import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrainingReview } from './training-review';
import { replayRange } from './training-replay';
import type { TrainingSession } from './training';

const series: TrainingSession = {
  id: 'id',
  date: '2026-01-05',
  table: 'Leonhart',
  team: 'home',
  defence: 'none',
  drill: '5-3',
  target: 'near',
  count: 5,
  playerId: null,
  partnerId: null,
  comment: '',
  source: 'file',
  start: 10,
  duration: 15,
  scanned: true,
  hasVideo: false,
  attempts: [
    { time: 11, result: 'unknown' },
    { time: 15, result: 'received', line: 'bank' },
    { time: 23, result: 'intercepted' },
  ],
};

function review(session = series, file: File | null = null) {
  const fixture = TestBed.createComponent(TrainingReview);
  const component = fixture.componentInstance;
  fixture.componentRef.setInput('session', session);
  fixture.componentRef.setInput('file', file);
  component.changed.subscribe((updated) => fixture.componentRef.setInput('session', updated));
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const click = (text: string) => {
    const button = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent!.trim().startsWith(text) || b.getAttribute('aria-label') === text,
    )!;
    button.click();
    fixture.detectChanges();
  };
  const change = (selector: string, value: string, event = 'change') => {
    const control = root.querySelector<HTMLInputElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event(event));
    fixture.detectChanges();
  };
  return { root, click, change, fixture, session: component.session };
}

describe('Training review', () => {
  it('updates only the selected attempt in a filtered list and keeps open attempts out of the denominator', () => {
    const { root, session, click, change } = review();
    expect(root.textContent).toContain('50 %');
    click('Offen');
    expect(root.querySelectorAll('li')).toHaveLength(1);
    change('[aria-label="Passweg 1"]', 'bank');
    expect(root.textContent).toContain('Bande 1/1');
    change('[aria-label="Ergebnis 1"]', 'received');
    expect(root.textContent).toContain('67 %');
    expect(root.textContent).toContain('Bande 2/2');
    expect(session().attempts[0]).toEqual({
      time: 11,
      result: 'received',
      manual: true,
      line: 'bank',
    });
    expect(series.attempts[0]).toEqual({ time: 11, result: 'unknown' });
    click('Misslungen');
    expect(root.querySelector('[aria-label="Ergebnis 3"]')).toBeTruthy();
    click('Versuch 3 entfernen');
    expect(root.textContent).toContain('100 %');
    click('Rückgängig');
    expect(session().attempts[2]).toEqual(series.attempts[2]);
    change('textarea', 'Bande üben', 'input');
    expect(session().comment).toBe('Bande üben');
  });

  it('allows insertion without a video, respecting segment bounds and chronological order', () => {
    const { root, session, click, change } = review();
    for (const seconds of ['', '2', '26', '15.002']) {
      change('input[type="number"]', seconds);
      click('Ergänzen');
      expect(root.querySelector('[role="alert"]')).toBeTruthy();
      expect(session().attempts).toHaveLength(3);
    }
    change('input[type="number"]', '13.5');
    click('Ergänzen');
    expect(session().attempts[1]).toEqual({ time: 13.5, result: 'unknown', manual: true });
    expect(root.textContent).toContain('50 %');
  });

  it('separates shot direction from goals', () => {
    const { root, session, change } = review({
      ...series,
      drill: 'shot',
      attempts: [{ time: 14, result: 'unknown' }],
    });
    change('select', 'near');
    expect(session().attempts[0].result).toBe('hit');
    root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    change('select', 'middle');
    expect(session().attempts[0]).toMatchObject({ result: 'missed', goal: true });
    change('select', '');
    expect(session().attempts[0]).toMatchObject({ result: 'unknown', goal: true });
  });

  it('resolves new attempts against the live timeline and scores corrections independently', () => {
    const { root, session, click, change } = review({
      ...series,
      source: 'camera',
      drill: 'shot',
      randomTargets: true,
      cues: [
        { time: 10, target: 'near' },
        { time: 15, target: 'far' },
      ],
      attempts: [{ time: 14, target: 'near', zone: 'near', result: 'hit' }],
    });
    change('input[type="number"]', '16');
    click('Ergänzen');
    expect(session().attempts[1]).toMatchObject({ target: 'far', result: 'unknown' });
    click('Alle');
    change('[aria-label="Schussrichtung 2"]', 'near');
    expect(root.textContent).toContain('fern 0/1');
    change('[aria-label="Ziel 2"]', 'near');
    expect(root.textContent).toContain('nah 2/2');
    change('[aria-label="Schussrichtung 2"]', 'wide');
    expect(root.textContent).toContain('nah 1/2');
    change('[aria-label="Ziel 2"]', '');
    expect(session().attempts[1]).toMatchObject({
      zone: null,
      target: undefined,
      result: 'unknown',
    });
    expect(root.textContent).toContain('nah 1/1');
    click('Versuch 2 entfernen');
    click('Rückgängig');
    expect(session().attempts[1].target).toBeUndefined();
    expect(session().cues![1].target).toBe('far');
  });
});

describe('Training replay', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it('aligns the releases when either clip is near a boundary', () => {
    expect(replayRange(10, 30, 10.5, 29)).toEqual({ start: 10, end: 11.5, offset: 18.5 });
    expect(replayRange(10, 30, 29, 10.5)).toEqual({ start: 28.5, end: 30, offset: -18.5 });
    expect(replayRange(10, 30, null, null)).toEqual({ start: 10, end: 30, offset: 0 });
  });

  function videoReview() {
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL() {
          return 'blob:test';
        }
        static override revokeObjectURL = revoke;
      },
    );
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(3);
    const setup = review(series, new File([], 'series.webm'));
    setup.change('app-training-replay select', '11');
    setup.change('app-training-replay label:nth-child(2) select', '23');
    return { ...setup, revoke };
  }

  it('links coaching to one failure, one success and the first open scene', () => {
    const { root, click, fixture } = videoReview();
    click('Versuche 3 und 2 vergleichen');
    click('Zum Abspiel');
    expect(Array.from(root.querySelectorAll('video'), (v) => v.currentTime)).toEqual([23, 15]);
    click('Offene Versuche prüfen');
    expect(root.querySelectorAll('li')).toHaveLength(1);
    expect(root.querySelectorAll('video')).toHaveLength(1);
    click('Zum Abspiel');
    expect(root.querySelector('video')!.currentTime).toBe(11);
    fixture.destroy();
  });

  it('compares two attempts, changes speed and inserts an open attempt at the media time', () => {
    const { root, fixture, click, session, change, revoke } = videoReview();
    const videos = root.querySelectorAll('video');
    expect(videos).toHaveLength(2);
    click('Zum Abspiel');
    expect(videos[0].currentTime).toBe(11);
    expect(videos[1].currentTime).toBe(23);
    click('0,25×');
    expect(videos[0].playbackRate).toBe(0.25);
    expect(videos[1].playbackRate).toBe(0.25);
    change('app-training-replay select', '');
    expect(root.querySelectorAll('video')).toHaveLength(1);
    change('input[type="range"]', '14.12', 'input');
    click('Versuch bei');
    expect(session().attempts[1]).toMatchObject({ time: 14.12, result: 'unknown' });
    fixture.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });

  it('corrects playback drift and stops both players at the shared boundary', async () => {
    const { root, fixture, click } = videoReview();
    const videos = root.querySelectorAll('video');
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    click('Abspielen');
    await fixture.whenStable();
    expect(play).toHaveBeenCalledTimes(2);
    videos[0].currentTime = 11.2;
    videos[1].currentTime = 22.8;
    await new Promise(requestAnimationFrame);
    expect(videos[1].currentTime).toBeCloseTo(23.2);
    videos[0].currentTime = 13.1;
    await new Promise(requestAnimationFrame);
    fixture.detectChanges();
    expect(videos[0].currentTime).toBe(13);
    expect(videos[1].currentTime).toBe(25);
    expect(root.textContent).toContain('Abspielen');
    fixture.destroy();
  });
});
