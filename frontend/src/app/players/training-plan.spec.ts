import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import type { Game } from '../core/models';
import { SceneService } from '../core/scene-service';
import { ScoutingStore } from '../core/scouting-store';
import { LEONHART_PRO_TOURNAMENT as table } from '../vision/leonhart';
import { Scouting, type PassRecord, type ShotRecord } from '../vision/scouting';
import { practicePlan, TrainingPlan } from './training-plan';

const player = { id: 'p', position: 'attack' } as const;
function match(day: number, attack = 'p', defense = 'p'): Game {
  return {
    id: 'match' + day,
    title: 'Spiel ' + day,
    playedAt: new Date(Date.UTC(2026, 1, day)).toISOString(),
    updatedAt: '',
    deleted: false,
    format: attack === defense ? '1v1' : '2v2',
    homeDefenseId: 'opponent',
    homeAttackId: 'opponent',
    awayAttackId: attack,
    awayDefenseId: defense,
    scoreAway: 0,
    scoreHome: 0,
    data: {
      teams: {
        home: new Scouting(table, 'home').snapshot(),
        away: new Scouting(table, 'away').snapshot(),
      },
    },
  };
}
function passes(count: number, missed: number, fields: Partial<PassRecord> = {}): PassRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    fromRod: 'midfield',
    targetRod: 'attack',
    success: i >= missed,
    from: 'middle',
    zone: 'far',
    line: 'angled',
    time: 4 * i,
    ...fields,
  }));
}
const back = { fromRod: 'defense', targetRod: 'midfield' } as const;
const wide: ShotRecord = {
  role: 'attack',
  zone: null,
  setup: 'stand',
  pinned: false,
  line: 'straight',
  speedKmh: 18,
  scored: false,
};

describe('personal practice plan', () => {
  it('proposes neutral blocks for a small sample, without blending roles, opponents or tentative events', () => {
    const a = match(1),
      b = match(2, 'p', 'someone');
    a.data.teams.away.passes = [
      ...passes(4, 4),
      ...passes(2, 2, { inferred: true }),
      ...passes(2, 2, { outcome: 'unseen' }),
    ];
    b.data.teams.away.passes = [...passes(3, 3), ...passes(10, 10, back)];
    b.data.teams.home.passes = passes(10, 10);
    const plan = practicePlan({ ...player, position: 'defense' }, [a, b]);
    expect(plan.focus).toBeUndefined();
    expect(plan.enough).toBe(false);
    expect(plan.blocks.map((b) => b.params.defence)).toEqual(['none', 'fixed']);
    expect(plan.drill).toBe('2-5');
    expect(plan.blocks[0].params.partner).toBeNull();
  });

  it('ranks the largest share in the last five personal games and ignores unrelated games and deletes', () => {
    const games = Array.from({ length: 6 }, (_, i) => match(i + 1));
    for (const g of games) {
      g.data.teams.away.passes = [
        ...passes(1, 1, { returnedFromAttack: true }),
        ...passes(3, 2, back),
      ];
    }
    games[0].data.teams.away.passes = passes(10, 0);
    const plan = practicePlan(player, [
      ...games,
      match(9, 'x', 'y'),
      { ...match(10), deleted: true },
    ]);
    expect(plan.focus).toMatchObject({ role: 'single', drill: '5-3', total: 5, bounced: 5 });
    expect(plan.blocks[0].params).toMatchObject({ partner: null, team: 'away', defence: 'none' });
    expect(plan.blocks[1].params.defence).toBe('active');
  });

  it('separates receiving partners and assigns only the defending segment to its passer', () => {
    const a = match(1, 'bea', 'p'),
      b = match(2, 'lea', 'p');
    a.data.teams.away.passes = passes(3, 3, back);
    b.data.teams.away.passes = passes(3, 3, back);
    const later = match(3, 'p', 'bea');
    later.data.teams.away.passes = passes(5, 5, back);
    a.data.segments = [
      { from: 0, swapped: [], teams: a.data.teams },
      { from: 40, swapped: ['away'], teams: later.data.teams },
    ];
    expect(practicePlan(player, [a, b]).focus).toBeUndefined();
    const c = match(4, 'bea', 'p');
    c.data.teams.away.passes = passes(2, 0, back);
    expect(practicePlan(player, [a, b, c]).focus).toMatchObject({
      drill: '2-5',
      role: 'defense',
      partner: 'bea',
      total: 5,
    });
  });

  it('uses only measured wide shots for accuracy and ignores saved shots', () => {
    const g = match(2, 'p', 'bea');
    const shots = [
      ...Array(5).fill({ ...wide, zone: 'near' }),
      { ...wide, estimated: true },
      { ...wide, role: 'defense' },
    ];
    g.data.teams.away.shots = shots;
    expect(practicePlan(player, [g]).focus).toBeUndefined();
    shots.push(wide, wide, wide);
    const plan = practicePlan(player, [g]);
    expect(plan.focus).toMatchObject({ drill: 'shot', role: 'attack', partner: null, total: 8 });
    expect(plan.focus.misses).toHaveLength(3);
    expect(plan.blocks[0].params.target).toBe('middle');
  });

  it('opens the two configured blocks and links to the source scene with its original timestamp', () => {
    const g = match(4, 'bea', 'p');
    g.data.teams.away.passes = passes(5, 3, back);
    const show = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: ScoutingStore,
          useValue: { games: signal([g]), player: () => ({ name: 'Bea' }) },
        },
        { provide: SceneService, useValue: { canShow: () => true, show } },
      ],
    });
    const fixture = TestBed.createComponent(TrainingPlan);
    fixture.componentRef.setInput('player', player);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const blocks = root.querySelectorAll<HTMLAnchorElement>('a[href^="/training"]');
    expect(blocks).toHaveLength(2);
    expect(Object.fromEntries(new URL(blocks[0].href).searchParams)).toEqual({
      drill: '2-5',
      count: '10',
      player: 'p',
      partner: 'bea',
      team: 'away',
      defence: 'fixed',
      target: 'middle',
    });
    expect(root.textContent).toContain('mit Bea');
    expect(root.querySelector('a[href="/games/match4"]')).toBeTruthy();
    root.querySelector('button')!.click();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ gameId: 'match4', time: 0 }));
  });
});
