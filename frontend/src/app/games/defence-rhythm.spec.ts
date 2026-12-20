import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Game } from '../core/models';
import { SceneService } from '../core/scene-service';
import { ScoutingStore } from '../core/scouting-store';
import { TABLE } from '../vision/active-table';
import type { DefencePattern } from '../vision/defence-motion';
import { Scouting, type ShotRecord } from '../vision/scouting';
import { defenceCounts, defenceScenes } from './defence-analysis';
import { DefenceRhythm } from './defence-rhythm';

const goalie: DefencePattern = {
  role: 'goalie',
  range: 80,
  reversals: 6,
  interval: 0.25,
  steps: '++--++--++--++--++--',
  coverage: '.'.repeat(20) + 'x',
};
const defense: DefencePattern = {
  role: 'defense',
  range: 65,
  reversals: 5,
  steps: '--++--++--++--++--++',
  coverage: '.'.repeat(21),
};

function shot(time: number, ...defence: DefencePattern[]): ShotRecord {
  return {
    time,
    defence,
    zone: 'far',
    setup: 'stand',
    pinned: false,
    line: 'straight',
    speedKmh: 14,
    scored: false,
  };
}

function game(...awayShots: ShotRecord[]): Game {
  const home = new Scouting(TABLE, 'home').snapshot();
  const away = new Scouting(TABLE, 'away').snapshot();
  away.shots = awayShots;
  return {
    id: 'test',
    title: 'Match',
    playedAt: '',
    updatedAt: '',
    deleted: false,
    scoreHome: 0,
    scoreAway: 0,
    format: '2v2',
    homeDefenseId: 'Kim',
    homeAttackId: 'Pat',
    awayDefenseId: null,
    awayAttackId: null,
    data: { teams: { home, away }, start: 2, video: { name: 'example', key: 'k', slowMotion: 2 } },
  };
}

describe('saved defensive observations', () => {
  it('counts shared movement at matched times, including opposite travel and double coverage', () => {
    const g = game(
      shot(3, goalie, defense),
      shot(5, goalie, { ...defense, steps: goalie.steps, coverage: goalie.coverage }),
      shot(7, goalie, { ...defense, steps: '++++----++++----++++' }),
      shot(9, goalie, { ...defense, steps: '+++++++......???????' }),
      shot(11),
    );
    const rows = defenceScenes(g);
    expect(rows.map((s) => s.timing?.relation)).toEqual([
      'opposite',
      'together',
      'mixed',
      undefined,
      undefined,
    ]);
    expect(rows[1]).toMatchObject({
      before: 'open',
      release: 'both',
      change: 'closed',
      playerId: 'Kim',
    });
    expect(defenceCounts(rows)).toMatchObject({
      observed: 4,
      regular: 4,
      comparable: 4,
      closed: 4,
      paired: 3,
      together: 1,
      opposite: 1,
    });
  });

  it('preserves legacy readings and counts a lane as free only with both rods visible', () => {
    const rows = defenceScenes(
      game(
        shot(
          3,
          { ...goalie, coverage: undefined, coversLine: true },
          { ...defense, coverage: undefined, coversLine: false },
        ),
        shot(5, defense),
        shot(6, { ...goalie, coverage: 'x'.repeat(20) + '.' }, defense),
      ),
    );
    expect(rows[0]).toMatchObject({ release: 'goalie', before: 'unknown', change: null });
    expect(rows[1]).toMatchObject({ release: 'unknown', before: 'unknown', change: null });
    expect(rows[2]).toMatchObject({ release: 'open', before: 'goalie', change: 'opened' });
    expect(defenceCounts(rows).comparable).toBe(1);
  });

  it('attributes to the current defender and never compares with the previous lineup', () => {
    const g = game(shot(4.1, goalie, defense));
    g.data.segments = [{ from: 4, swapped: ['home'], teams: g.data.teams }];
    expect(defenceScenes(g)).toMatchObject([{ playerId: 'Pat', before: 'unknown', change: null }]);
  });

  it('shows the media clock but seeks with stream times and updates after a side switch', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: SceneService, useValue: { canShow: () => true } },
        { provide: ScoutingStore, useValue: { player: (id: string) => ({ name: id }) } },
      ],
    });
    const g = game(shot(3, goalie, defense));
    g.data.teams.home.shots = [shot(5, defense)];
    const f = TestBed.createComponent(DefenceRhythm);
    f.componentRef.setInput('game', g);
    const sought: number[] = [];
    f.componentInstance.seek.subscribe((time) => sought.push(time));
    f.detectChanges();
    const host: HTMLElement = f.nativeElement;
    const details = host.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    f.detectChanges();
    expect(host.textContent).toContain('00:06,00');
    expect(host.textContent).toContain('Meist gegenläufig');
    expect(host.querySelectorAll('.samples i').length).toBe(42);
    const click = (name: string) =>
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.textContent?.includes(name))!
        .click();
    click('0,3 s vorher');
    click('Zum Schuss');
    expect(sought).toEqual([2.7, 3]);
    click('Gast verteidigt');
    f.detectChanges();
    expect(host.textContent).toContain('00:10,00');
    expect(host.textContent).not.toContain('Meist gegenläufig');
  });
});
