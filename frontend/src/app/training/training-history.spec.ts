import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import type { Game } from '../core/models';
import { ScoutingStore } from '../core/scouting-store';
import { PlayerRoles, rolesOf } from '../players/player-roles';
import { LEONHART_PRO_TOURNAMENT as table } from '../vision/leonhart';
import { Scouting, type PassRecord, type ShotRecord } from '../vision/scouting';
import type { TrainingSession } from './training';
import { TrainingHistory } from './training-history';
import { transfer } from './training-stats';

const day = (n: number) => new Date(Date.UTC(2026, 11, n)).toISOString();
const session: TrainingSession = {
  id: 'one',
  date: day(10),
  drill: '5-3',
  defence: 'fixed',
  playerId: 'ana',
  partnerId: null,
  target: 'near',
  team: 'home',
  table: 'Leonhart',
  source: 'camera',
  count: 2,
  attempts: [
    { time: 1, result: 'received' },
    { time: 5, result: 'unknown' },
  ],
  duration: 7,
  start: 0,
  comment: 'Mehr über Bande',
  scanned: true,
  hasVideo: false,
};
const partner: TrainingSession = {
  ...session,
  id: 'two',
  drill: '2-5',
  defence: 'active',
  partnerId: 'bea',
};
const pass: PassRecord = {
  fromRod: 'midfield',
  targetRod: 'attack',
  from: 'middle',
  zone: 'near',
  line: 'angled',
  time: 1,
  success: true,
};
const pass25: PassRecord = { ...pass, fromRod: 'defense', targetRod: 'midfield' };
const shot: ShotRecord = {
  role: 'attack',
  zone: 'far',
  setup: 'stand',
  pinned: false,
  line: 'straight',
  speedKmh: 31,
  time: 2,
  scored: true,
};
function game(n: number, attack = 'ana', defense = 'ana', passes = [pass]): Game {
  const away = new Scouting(table, 'away').snapshot();
  away.passes = passes;
  return {
    id: 'g' + n,
    title: 'Runde ' + n,
    playedAt: day(n),
    format: attack === defense ? '1v1' : '2v2',
    homeDefenseId: 'clara',
    homeAttackId: 'clara',
    awayAttackId: attack,
    awayDefenseId: defense,
    scoreHome: 0,
    scoreAway: 0,
    data: { teams: { home: new Scouting(table, 'home').snapshot(), away } },
    updatedAt: day(n),
    deleted: false,
  };
}

function swapped() {
  const first = game(11, 'bea', 'ana', [pass25, pass]);
  const second = game(11, 'ana', 'bea', [
    { ...pass25, targetRod: 'attack' },
    { ...pass25, success: false, inferred: true },
    { ...pass, success: false },
  ]);
  first.data.teams.home.shots = [shot];
  second.data.teams.away.shots = [shot];
  first.data.segments = [
    { from: 0, swapped: [], teams: first.data.teams },
    { from: 10, swapped: ['away'], teams: second.data.teams },
    { from: 20, swapped: [], teams: game(11, 'bea', 'ana', []).data.teams },
  ];
  return first;
}

describe('match transfer', () => {
  it('uses the nearest three games in each direction and includes games with no attempts', () => {
    const matches = [
      game(14),
      game(7),
      game(6),
      game(8),
      game(9),
      game(11, 'ana', 'ana', []),
      game(12),
      game(13, 'ana', 'ana', [
        { ...pass, inferred: true },
        { ...pass, success: false },
      ]),
      { ...game(11), deleted: true },
      game(10),
    ];
    const [result] = transfer(session, matches);
    expect(result.before.games.map((g) => g.id)).toEqual(['g7', 'g8', 'g9']);
    expect(result.after.games.map((g) => g.id)).toEqual(['g11', 'g12', 'g13']);
    expect(result.after).toMatchObject({ success: 1, known: 2, unknown: 1, rate: 50 });
    expect(transfer({ ...session, playerId: null }, matches)).toEqual([]);
  });

  it('keeps only the assigned passing and receiving roles, even after a swap', () => {
    const matches = [
      game(11),
      swapped(),
      game(12, 'clara', 'ana'),
      game(14, 'ana', 'bea'),
      game(13, 'bea', 'ana', [{ ...pass25, targetRod: 'attack' }]),
    ];
    const rows = transfer(partner, matches);
    expect(rows).toHaveLength(1);
    expect(rows[0].format).toBe('2v2');
    expect(rows[0].after.games.map((g) => g.id)).toEqual(['g11', 'g13']);
    expect(rows[0].after).toMatchObject({ success: 1, total: 1 });
  });

  it('uses the receiving role in doubles if the passer trained anonymously', () => {
    const matches = [
      game(11, 'bea', 'bea', [pass25]),
      game(12, 'bea', 'devi', [pass25]),
      game(13, 'ana', 'bea', [pass25]),
    ];
    const rows = transfer({ ...partner, playerId: null }, matches);
    expect(rows).toHaveLength(1);
    expect(rows[0].after.games.map((g) => g.id)).toEqual(['g12']);
  });

  it('splits singles and doubles, and projects the third from the attacking side', () => {
    const game1 = game(9);
    game1.data.teams.away.shots = [{ ...shot, zone: 'near' }];
    const rows = transfer({ ...session, drill: 'shot' }, [swapped(), game1]);
    expect(rows).toMatchObject([
      { format: '1v1', before: { total: 1, success: 0 } },
      { format: '2v2', after: { total: 1, success: 1 } },
    ]);
  });

  it('compares goals per shot in games without assuming the player received any cue', () => {
    const match = game(9);
    match.data.teams.away.shots = [
      { ...shot, zone: 'near', scored: true },
      { ...shot, zone: 'near', scored: false },
      { ...shot, role: 'defense', scored: true },
    ];
    const [row] = transfer(
      {
        ...session,
        drill: 'shot',
        randomTargets: true,
        cues: [{ time: 0, target: 'far' }],
      },
      [match],
    );
    expect(row.before).toMatchObject({ total: 2, success: 1, rate: 50 });
  });

  it('credits personal actions to the actual rods and handoffs to each pairing only once', () => {
    const rows = rolesOf('ana', [swapped(), game(8, 'clara', 'ana'), game(5)]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      role: 'defense',
      partnerId: 'bea',
      games: 1,
      buildUp: { success: 1, total: 1 },
      conceded: { total: 1, success: 1 },
      midfield: { total: 0 },
      direct: { total: 0 },
    });
    expect(rows[1]).toMatchObject({
      role: 'attack',
      partnerId: 'bea',
      games: 1,
      direct: { success: 1, total: 1 },
      buildUp: { total: 0 },
      attack: { total: 1, success: 1 },
      conceded: { total: 0 },
      midfield: { total: 1, success: 0 },
    });
    expect(rows[2]).toMatchObject({ role: 'defense', partnerId: 'clara', games: 1 });
    expect(rows[3]).toMatchObject({ role: 'single', partnerId: null, midfield: { total: 1 } });
  });

  it('shows both roles with the current partner name after a swap', () => {
    const fixture = TestBed.createComponent(PlayerRoles);
    fixture.componentRef.setInput('playerId', 'ana');
    fixture.componentRef.setInput('players', [{ id: 'bea', name: 'Bea' }]);
    fixture.componentRef.setInput('games', [swapped()]);
    fixture.detectChanges();
    const cards: NodeListOf<HTMLElement> = fixture.nativeElement.querySelectorAll('article');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Doppel · Abwehr');
    expect(cards[0].textContent).toContain('mit Bea');
    expect(cards[0].textContent).not.toContain('Pass 5 → 3');
    expect(cards[1].textContent).toContain('Doppel · Sturm');
    expect(cards[1].textContent).toContain('Pass 5 → 3');
    expect(cards[1].textContent).not.toContain('Gegentore');
  });
});

describe('training history', () => {
  function setup() {
    const store = {
      players: signal([
        { id: 'ana', name: 'Ana' },
        { id: 'bea', name: 'Bea' },
      ]),
      trainingSessions: signal([session, partner]),
      games: signal([game(9), swapped()]),
    };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ScoutingStore, useValue: store }],
    });
    const fixture = TestBed.createComponent(TrainingHistory);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    return { store, fixture, root };
  }

  it('includes the receiver in the profile, opens exactly the relevant games and reacts to edits', () => {
    const { fixture, root, store } = setup();
    fixture.componentRef.setInput('playerId', 'bea');
    fixture.detectChanges();
    expect(root.querySelectorAll('article')).toHaveLength(1);
    expect(root.textContent).toContain('Ana → Bea');
    expect(root.textContent).toContain('1/1 · 100 %');
    expect(root.querySelector('a[href="/training?player=bea"]')).toBeTruthy();
    expect(root.querySelector('a[href="/training?repeat=two"]')).toBeTruthy();
    root.querySelector('button')!.click();
    fixture.detectChanges();
    expect(root.querySelector('a[href="/games/g11"]')).toBeTruthy();
    expect(root.querySelector('a[href="/games/g9"]')).toBeNull();
    store.trainingSessions.set([session]);
    fixture.detectChanges();
    expect(root.querySelectorAll('article')).toHaveLength(0);
  });

  it('combines drill, player and defence filters', () => {
    const { fixture, root } = setup();
    const filters = root.querySelectorAll('select');
    function change(index: number, value: string) {
      filters[index].value = value;
      filters[index].dispatchEvent(new Event('change'));
      fixture.detectChanges();
    }
    expect(root.querySelectorAll('article')).toHaveLength(2);
    change(0, 'bea');
    expect(root.querySelectorAll('article')).toHaveLength(1);
    change(1, '5-3');
    expect(root.querySelectorAll('article')).toHaveLength(0);
    change(0, '');
    expect(root.querySelector('a[href="/training/one"]')).toBeTruthy();
    change(2, 'active');
    expect(root.querySelectorAll('article')).toHaveLength(0);
  });
});
