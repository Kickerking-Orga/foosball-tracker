import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import type { Game, GameData } from '../core/models';
import { SceneService } from '../core/scene-service';
import { ScoutingStore } from '../core/scouting-store';
import { LEONHART_PRO_TOURNAMENT as table } from '../vision/leonhart';
import { Scouting, type PassRecord, type ShotRecord } from '../vision/scouting';
import { AttackChains } from './attack-chains';
import { attackReport } from './attack-report';
import { editGameData } from './game-review';

function pass(time: number, patch: Partial<PassRecord> = {}): PassRecord {
  return {
    time,
    line: 'straight',
    from: 'middle',
    zone: 'middle',
    success: true,
    fromRod: 'midfield',
    targetRod: 'attack',
    outcome: 'received',
    ...patch,
  };
}

function shot(time: number, patch: Partial<ShotRecord> = {}): ShotRecord {
  return {
    time,
    role: 'attack',
    line: 'straight',
    pinned: true,
    speedKmh: 30,
    setup: 'pull',
    scored: true,
    zone: 'near',
    ...patch,
  };
}

function teams(): GameData['teams'] {
  return {
    home: new Scouting(table, 'home').snapshot(),
    away: new Scouting(table, 'away').snapshot(),
  };
}

function game(): Game {
  const count = teams();
  count.home.passes = [pass(1, { fromRod: 'defense', targetRod: 'midfield' }), pass(4)];
  count.home.possessions = [
    { role: 'midfield', from: 1.3, until: 3.9 },
    { role: 'attack', from: 4.2, until: 8.95 },
  ];
  count.home.shots = [shot(9)];
  return {
    id: 'g',
    title: 'Spiel',
    playedAt: '',
    format: '2v2',
    homeAttackId: 'front',
    homeDefenseId: 'back',
    awayAttackId: null,
    awayDefenseId: null,
    scoreHome: 1,
    scoreAway: 0,
    data: { teams: count },
    updatedAt: '',
    deleted: false,
  };
}

describe('attack chains from confirmed controls', () => {
  it('counts a 2 → 5 → 3 → goal once and reports a separate direct attack for the other side', () => {
    const g = game();
    g.data.goals = [{ time: 9.18, team: 'home' }];
    g.data.teams.away.passes = [pass(10, { fromRod: 'defense' })];
    g.data.teams.away.possessions = [{ role: 'attack', from: 10.4, until: 12.9 }];
    g.data.teams.away.shots = [shot(13, { scored: false })];
    const [home] = attackReport(g, 'home');
    const [guest] = attackReport(g, 'away');
    expect(home!.routes).toEqual([
      { route: '2 → 5', count: 1, midfield: 1, attack: 1, shots: 1, goals: 1, stopped: 0, open: 0 },
    ]);
    expect(home!.attacks.map((a) => a.steps.map((p) => p.time))).toEqual([[1, 4]]);
    expect(guest!.routes).toEqual([
      { route: '2 → 3', count: 1, midfield: 0, attack: 1, shots: 1, goals: 0, stopped: 0, open: 0 },
    ]);
    expect(guest!.attacks[0]!.end).toBe('shot');
  });

  it('links retries only after a confirmed recovery and distinguishes the second route', () => {
    const g = game(),
      { home } = g.data.teams;
    home.passes.splice(
      1,
      0,
      pass(2, { outcome: 'blocked', success: false }),
      pass(3, { outcome: 'recovered', success: false }),
    );
    home.passes[3]!.line = 'bank';
    home.possessions!.splice(
      0,
      1,
      { role: 'midfield', from: 1.3, until: 2 },
      { role: 'midfield', from: 2.45, until: 2.94 },
      { role: 'midfield', from: 3.2, until: 3.5 },
      { role: 'midfield', from: 3.65, until: 4 },
    );
    const [part] = attackReport(g, 'home');
    expect(part!.attacks).toHaveLength(1);
    expect(part!.attacks[0]!.end).toBe('goal');
    expect(part!.same).toEqual({ attempts: 1, caught: 0 });
    expect(part!.changed).toEqual({ attempts: 1, caught: 1 });
    expect(part!.errors.map((e) => e.time)).toEqual([2, 3]);
    home.possessions!.splice(1, 1);
    expect(attackReport(g, 'home')[0]!.attacks).toHaveLength(2);
  });

  it('leaves a loose second ball open but recognises opposing control after the block', () => {
    const g = game();
    g.data.teams.home.passes.splice(0, 1, pass(1, { outcome: 'blocked', success: false }));
    g.data.teams.home.possessions!.shift();
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('open');
    g.data.teams.away.possessions = [{ from: 1.52, until: 2.6, role: 'midfield' }];
    const [part] = attackReport(g, 'home');
    expect(part!.attacks[0]!.end).toBe('turnover');
    expect(part!.attacks[0]!.steps[0]!.rebound?.team).toBe('away');
    expect(part!.attacks[1]!.end).toBe('goal');
  });

  it.each([
    'cut',
    'goal',
    'other action',
    'other side',
    'other rod',
    'late control',
    'lost control',
  ])('does not join through an interruption (%s)', (kind) => {
    const g = game();
    const { home, away } = g.data.teams;
    switch (kind) {
      case 'cut':
        home.breaks = [2.4];
        break;
      case 'goal':
        g.data.goals = [{ time: 2.7, team: 'away' }];
        break;
      case 'other action':
        away.passes = [pass(2.4, { inferred: true })];
        break;
      case 'other side':
        away.possessions = [{ from: 2, until: 2.3, role: 'goalie' }];
        break;
      case 'other rod':
        home.possessions!.push({ from: 2, until: 2.3, role: 'goalie' });
        break;
      case 'late control':
        home.possessions![0]!.from = 3;
        break;
      case 'lost control':
        home.possessions![0]!.until = 2;
        break;
    }
    const [part] = attackReport(g, 'home');
    expect(part!.attacks.map((a) => a.end)).toEqual(['open', 'goal']);
    expect(part!.routes[1]!.route).toBe('5 → 3');
  });

  it('offers a separate replay after an occlusion without awarding a shot or goal to this build-up', () => {
    const g = game();
    const { home, away } = g.data.teams;
    home.possessions![1]!.until = 5;
    home.breaks = [5.65];
    const [part] = attackReport(g, 'home');
    const candidate = () => attackReport(g, 'home')[0]!.attacks[0]!.steps[1]!.review;
    expect(candidate()).toMatchObject({
      from: 4,
      to: 9,
      kind: 'Schuss',
      pin: false,
      confirmed: false,
    });
    expect(part!.routes[0]).toMatchObject({ shots: 0, goals: 0, open: 1 });
    home.possessions![1]!.pinUntil = 8.86;
    expect(candidate()?.pin).toBe(true);
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('open');
    g.data.reviewedLinks = [{ team: 'home', from: 4, to: 9 }];
    expect(candidate()?.confirmed).toBe(true);
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('goal');
    away.possessions = [{ from: 6, until: 7, role: 'goalie' }];
    expect(candidate()).toBeUndefined();
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('open');
    away.possessions = [];
    g.data.goals = [{ time: 6, team: 'home' }];
    expect(candidate()).toBeUndefined();
    g.data.goals = [];
    home.cuts = [7];
    expect(candidate()).toBeUndefined();
    home.cuts = [];
    home.shots = [shot(25)];
    expect(candidate()).toBeUndefined();
    home.shots = [shot(9, { role: 'defense' })];
    expect(candidate()).toBeUndefined();
  });

  it('merges two starts only for an explicitly reviewed pass on this team', () => {
    const g = game();
    g.data.teams.home.breaks = [2.4];
    g.data.reviewedLinks = [{ team: 'away', from: 1, to: 4 }];
    const [separate] = attackReport(g, 'home');
    expect(separate!.attacks).toHaveLength(2);
    expect(separate!.attacks[0]!.steps[0]!.review).toMatchObject({
      kind: 'Pass',
      confirmed: false,
    });
    g.data.reviewedLinks = [{ team: 'home', from: 1, to: 4 }];
    const [merged] = attackReport(g, 'home');
    expect(merged!.attacks).toHaveLength(1);
    expect(merged!.attacks[0]!.end).toBe('goal');
  });

  it('keeps a confirmed continuation when its shot is marked as a goal at release', () => {
    const g = game();
    g.data.goals = [];
    g.data.teams.home.shots = [shot(9, { scored: false })];
    g.data.teams.home.breaks = [6];
    g.data.reviewedLinks = [{ team: 'home', from: 4, to: 9 }];
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('shot');
    g.data = editGameData(
      g.data,
      { team: 'home', kind: 'shot', time: 9 },
      { action: 'goal', scored: true },
    );
    expect(g.data.goals).toEqual([{ team: 'home', time: 9 }]);
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('goal');
    g.data.teams.home.cuts = [9];
    expect(attackReport(g, 'home')[0]!.attacks[0]!.end).toBe('open');
  });

  it('starts fresh at a role swap and uses only the corrected segment, never the merged team total', () => {
    const g = game();
    const first = teams(),
      second = teams();
    first.home.passes = [g.data.teams.home.passes[0]!];
    first.home.possessions = [g.data.teams.home.possessions![0]!];
    second.home.passes = [g.data.teams.home.passes[1]!];
    second.home.possessions = [g.data.teams.home.possessions![1]!];
    second.home.shots = [shot(9)];
    g.data.segments = [
      { from: 0, swapped: [], teams: first },
      { from: 3.5, swapped: ['home'], teams: second },
    ];
    const [before, after] = attackReport(g, 'home');
    expect(before!.attacks[0]!.end).toBe('open');
    expect(before!.lineup.homeAttackId).toBe('front');
    expect(after!.attacks[0]!.end).toBe('goal');
    expect(after!.lineup.homeAttackId).toBe('back');
    g.data = editGameData(
      g.data,
      { team: 'home', time: 4, kind: 'pass' },
      { action: 'success', success: false },
    );
    expect(attackReport(g, 'home')[1]!.attacks[0]!.end).toBe('stopped');
  });

  it('counts first confirmed recoveries after shots separately from goals and unobserved follow-ups', () => {
    const g = game();
    g.format = '1v1';
    const { home, away } = g.data.teams;
    home.shots = [shot(9), ...[12, 16, 20, 24].map((t) => shot(t, { scored: false }))];
    home.possessions!.push({ from: 12.4, until: 13, role: 'midfield' });
    away.possessions = [
      { from: 16.4, until: 17, role: 'goalie' },
      { from: 20.5, until: 21, role: 'defense' },
    ];
    away.breaks = [20.2];
    const [part] = attackReport(g, 'home');
    expect(part!.rebounds.map((r) => r.control?.team)).toEqual([
      'home',
      'away',
      undefined,
      undefined,
    ]);
    expect(part!.retained).toBe(1);
    expect(part!.unclear).toBe(2);
  });

  it('never promotes an inferred pass or estimated shot to a measured step', () => {
    const g = game();
    const { home } = g.data.teams;
    home.passes[0]!.inferred = true;
    home.shots![0]!.estimated = true;
    expect(attackReport(g, 'home')[0]).toMatchObject({
      uncertain: 1,
      errors: [],
      attacks: [{ end: 'open', steps: [{ time: 4 }] }],
    });
  });

  it('keeps older timed passes visible without inventing follow-ups from timestamps', () => {
    const g = game();
    const { home } = g.data.teams;
    delete home.possessions;
    delete home.passes[1]!.fromRod;
    delete home.passes[1]!.targetRod;
    home.passes.push(pass(8.5, { time: undefined }));
    const [part] = attackReport(g, 'home');
    expect(part!.measured).toBe(false);
    expect(part!.attacks.map((a) => a.end)).toEqual(['open', 'open']);
    expect(part!.errors).toEqual([]);
  });
});

describe('attack chains in a saved game', () => {
  it('links to the correct team and keeps media and event times separate', () => {
    const g = game();
    g.data.video = { key: 'v', name: 'v', slowMotion: 4 };
    g.data.teams.away.passes = [pass(12.5, { outcome: 'blocked', success: false })];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SceneService, useValue: { canShow: () => true } },
        { provide: ScoutingStore, useValue: { player: (name: string) => ({ name }) } },
      ],
    });
    const fixture = TestBed.createComponent(AttackChains);
    fixture.componentRef.setInput('game', g);
    const seeks: number[] = [];
    fixture.componentInstance.seek.subscribe((time) => seeks.push(time));
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const details = root.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(root.textContent).toContain('back hinten / front vorne');
    expect(root.textContent).toContain('Tor von der Drei');
    root.querySelector<HTMLButtonElement>('[aria-label="Abschluss bei 0:36 ansehen"]')!.click();
    expect(seeks).toEqual([9]);
    const links: unknown[] = [];
    fixture.componentInstance.confirmLink.subscribe((request) => links.push(request));
    g.data.teams.home.breaks = [6];
    fixture.componentRef.setInput('game', { ...g });
    fixture.detectChanges();
    const link = { team: 'home', from: 4, to: 9 };
    root.querySelector<HTMLButtonElement>('.review button.chip')!.click();
    expect(links).toEqual([{ ...link, confirmed: true }]);
    g.data.reviewedLinks = [{ team: 'home', from: 4, to: 9 }];
    fixture.componentRef.setInput('game', { ...g });
    fixture.detectChanges();
    expect(root.textContent).toContain('Verknüpfung lösen');
    root.querySelector<HTMLButtonElement>('.review button.chip')!.click();
    expect(links[1]).toEqual({ ...link, confirmed: false });
    root.querySelectorAll<HTMLButtonElement>('.segmented button')[1]!.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('geblockt');
    expect(root.textContent).not.toContain('Tor von der Drei');
    expect(root.querySelector('a')!.getAttribute('href')).toBe(
      '/training?game=g&at=12.5&team=away&kind=pass',
    );
  });
});
