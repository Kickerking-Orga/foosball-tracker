import {Component, computed, inject, input, signal} from '@angular/core';
import {ScoutingStore} from '../core/scouting-store';
import type {GameLineup} from '../core/models';
import type {Calibration} from '../vision/calibration';
import {TEAM_LABELS, type Team} from '../vision/table';
import type {GameAnalysis} from './game-analysis';
import {assignSlot} from './match-stats';

@Component({
  selector: 'app-player-sides',
  template: `
    @for (side of sides(); track side.team) {
      <button
        type="button"
        class="tag"
        [class.chosen]="active() === side.team"
        [style.left.%]="side.x"
        [style.top.%]="side.y"
        [attr.aria-label]="side.label + ' zuordnen'"
        [attr.aria-expanded]="active() === side.team"
        (click)="active.set(active() === side.team ? null : side.team)"
      >
        <i [style.background]="side.color"></i>{{ side.name || side.label }} <span>⌄</span>
      </button>
    }
    @if (active(); as team) {
      <section role="group" [attr.aria-label]="labels[team] + ' besetzen'">
        <header>
          <strong>{{ labels[team] }}</strong>
          <select
            aria-label="Spielform"
            [value]="game().format()"
            (change)="format($any($event.target).value)"
          >
            <option value="1v1">1 gegen 1</option>
            <option value="2v2">2 gegen 2</option>
          </select>
          <button type="button" class="link" (click)="active.set(null)">Fertig</button>
        </header>
        @for (slot of slots(team); track slot.id) {
          <label
            >{{ slot.label }}
            <select (change)="pick(slot.id, $any($event.target).value)">
              <option value="" [selected]="!game().lineup()[slot.id]">Offen</option>
              @for (p of store.players(); track p.id) {
                <option [value]="p.id" [selected]="game().lineup()[slot.id] === p.id">
                  {{ p.name }}
                </option>
              }
            </select>
          </label>
        }
        <div class="new">
          <input
            type="text"
            aria-label="Neuer Spieler"
            maxlength="60"
            placeholder="Name oder Kürzel"
            #name
          />
          <button type="button" (click)="add(team, name)">Anlegen</button>
        </div>
        <small>Nur mit Einverständnis anlegen. Ein Kürzel genügt.</small>
      </section>
    }
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 3;
    }
    button,
    section {
      pointer-events: auto;
    }
    .tag {
      position: absolute;
      transform: translate(-50%, -50%);
      border: 1px solid #ffffff44;
      min-height: 28px;
      max-width: 28%;
      padding: 4px 8px;
      display: flex;
      align-items: center;
      gap: 6px;
      overflow: hidden;
      font-size: 12px;
      background: #0d171ce6;
      color: #fff;
      white-space: nowrap;
      box-shadow: 0 2px 6px #0004;
    }
    .tag.chosen {
      border-color: var(--accent);
    }
    i {
      width: 11px;
      height: 11px;
      border-radius: 50%;
      border: 1px solid #fff9;
      flex: none;
    }
    section {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: min(310px, 96%);
      max-height: 96%;
      overflow: auto;
      background: #111b18f7;
      color: #fff;
      border: 1px solid #ffffff36;
      box-shadow: 0 8px 26px #0006;
      padding: 0.75rem;
      border-radius: 12px;
      display: grid;
      gap: 0.45rem;
    }
    small {
      font-size: 0.72rem;
      color: #c5d0ca;
    }
    header,
    label,
    .new {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.55rem;
      font-size: 0.84rem;
    }
    input,
    select,
    button {
      min-height: 32px;
      padding: 0.3rem 0.55rem;
      width: auto;
      min-width: 0;
      font-size: 0.82rem;
    }
    input,
    select {
      flex: 1;
      background: #1a2b24;
      color: white;
      max-width: 70%;
    }
  `,
})
export class PlayerSides {
  readonly game = input.required<GameAnalysis>();
  readonly calibration = input.required<Calibration>();
  protected readonly active = signal<Team | null>(null);
  protected readonly labels = TEAM_LABELS;
  protected readonly store = inject(ScoutingStore);
  protected readonly sides = computed(() => {
    const c = this.calibration(),
      corners = c.corners;
    const center = {
      x: corners.reduce((n, p) => n + p.x, 0) / 4,
      y: corners.reduce((n, p) => n + p.y, 0) / 4,
    };
    const offset = (v: number, mid: number) =>
      Math.max(14, Math.min(86, (v + (v - mid) * 0.42) * 100));
    return (['home', 'away'] as const).map((team, i) => {
      const a = corners[i * 2]!,
        b = corners[i * 2 + 1]!;
      const color = team === 'home' ? c.homeColor : c.awayColor;
      const ids = this.slots(team).map((s) => this.game().lineup()[s.id]);
      const name = ids
        .map((id) => (id ? this.store.player(id)?.name : null))
        .filter(Boolean)
        .join(' / ');
      return {
        team,
        name,
        label: TEAM_LABELS[team],
        x: offset((a.x + b.x) / 2, center.x),
        y: offset((a.y + b.y) / 2, center.y),
        color: color ? 'rgb(' + [color.r, color.g, color.b].join(',') + ')' : '#999',
      };
    });
  });
  protected slots(team: Team) {
    const single = this.game().format() === '1v1';
    return (single ? ['Attack'] : ['Attack', 'Defense']).map((role) => ({
      id: (team + role + 'Id') as keyof GameLineup,
      label: single ? 'Spieler' : role === 'Attack' ? 'Sturm' : 'Abwehr',
    }));
  }
  protected format(format: '1v1' | '2v2') {
    if (format === '2v2') {
      this.game().lineup.update((l) => ({
        ...l,
        homeDefenseId: l.homeAttackId === l.homeDefenseId ? null : l.homeDefenseId,
        awayDefenseId: l.awayAttackId === l.awayDefenseId ? null : l.awayDefenseId,
      }));
    }
    this.game().format.set(format);
  }
  protected pick(key: keyof GameLineup, id: string) {
    this.game().lineup.update((l) => assignSlot(l, key, id || null));
  }
  protected async add(team: Team, input: HTMLInputElement) {
    if (!input.value.trim()) return;
    const slots = this.slots(team);
    const next = slots.find((s) => !this.game().lineup()[s.id]) ?? slots[0]!;
    const p = await this.store.addPlayer(
      input.value.trim(),
      next.id.endsWith('AttackId') ? 'attack' : 'defense',
    );
    this.pick(next.id, p.id);
    input.value = '';
  }
}
