import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Game } from '../core/models';
import { ScoutingStore } from '../core/scouting-store';
import { LEONHART_PRO_TOURNAMENT as table } from '../vision/leonhart';
import { Scouting, type ShotRecord } from '../vision/scouting';
import { quizShooters, ShotQuiz } from './shot-quiz';

const shot: ShotRecord = {
  time: 5,
  role: 'attack',
  zone: 'near',
  pinned: false,
  line: 'straight',
  setup: 'stand',
  speedKmh: 23,
  scored: false,
};

function game(): Game {
  const home = new Scouting(table, 'home').snapshot();
  const away = new Scouting(table, 'away').snapshot();
  home.shots = [shot];
  away.shots = [{ ...shot, time: 7, zone: 'far' }];
  return {
    id: 'test',
    title: 'Test',
    format: '2v2',
    playedAt: '',
    updatedAt: '',
    deleted: false,
    scoreHome: 0,
    scoreAway: 0,
    homeAttackId: 'Kim',
    homeDefenseId: 'Alex',
    awayAttackId: null,
    awayDefenseId: null,
    data: {
      teams: { home, away },
      start: 3,
      video: { key: 'test', name: 'test.webm', slowMotion: 1, duration: 20 },
    },
  };
}

describe('Reading opponents', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses the media clock and crops each lead-in at the recorded observation or position change', () => {
    const g = game();
    g.data.video!.slowMotion = 2;
    g.data.segments = [
      { from: 3, swapped: [], teams: g.data.teams },
      {
        from: 8,
        swapped: ['home'],
        teams: {
          home: { ...g.data.teams.home, shots: [{ ...shot, time: 9 }] },
          away: { ...g.data.teams.away, shots: [] },
        },
      },
    ];
    const result = quizShooters(g);
    expect(result.map((r) => r.playerId)).toEqual(['Kim', null, 'Alex']);
    expect(result[0].shots[0]).toMatchObject({
      start: 6,
      cut: 9.64,
      release: 10,
      end: 12.5,
      zone: 'near',
    });
    expect(result[2].shots[0]).toMatchObject({ start: 16, release: 18, end: 20 });
    expect(result[1].shots[0].zone).toBe('far');
  });

  it('omits wide or untimed shots and attempts without enough video on both sides', () => {
    const g = game();
    g.data.teams.home.shots = [
      { ...shot, time: 3.6 },
      { ...shot, zone: null },
      { ...shot, time: undefined },
      { ...shot, time: NaN },
    ];
    expect(quizShooters(g, 7.01)).toEqual([]);
    g.data.video = undefined;
    expect(quizShooters(g)).toEqual([]);
  });

  it('conceals the shot even after a late frame, scores each guess once and resets on opponent change', async () => {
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
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(3);
    const draw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: draw,
    } as unknown as CanvasRenderingContext2D);
    const store = {
      video: vi.fn().mockResolvedValue(new File([], 'test.webm')),
      player: (id: string) => ({ name: id }),
    };
    TestBed.configureTestingModule({ providers: [{ provide: ScoutingStore, useValue: store }] });
    const fixture = TestBed.createComponent(ShotQuiz);
    const root: HTMLElement = fixture.nativeElement;
    const click = async (name: string) => {
      Array.from(root.querySelectorAll('button'))
        .find((b) => b.textContent!.trim() === name)!
        .click();
      await fixture.whenStable();
    };
    fixture.componentRef.setInput('game', game());
    fixture.detectChanges();
    await store.video.mock.results[0].value;
    fixture.detectChanges();
    await fixture.whenStable();
    const video = root.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    fixture.detectChanges();
    expect(store.video).toHaveBeenCalledWith('test');
    expect(root.textContent).toContain('Du verteidigst für Gast');
    await click('Vorlauf ansehen');
    expect(video.currentTime).toBe(3);
    expect(draw).toHaveBeenCalled();
    draw.mockClear();
    video.currentTime = 5.1;
    await new Promise(requestAnimationFrame);
    fixture.detectChanges();
    expect(draw).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalled();
    expect(root.textContent).not.toContain('Erkannte Schussrichtung');
    await click('nah');
    expect(root.textContent).toContain('1 von 1 richtig');
    expect(video.playbackRate).toBe(0.5);
    await click('Auflösung wiederholen');
    expect(root.textContent).toContain('1 von 1 richtig');
    const select = root.querySelector('select')!;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.textContent).toContain('Du verteidigst für Heim');
    expect(root.textContent).toContain('0 von 0 richtig');
    fixture.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });
});
