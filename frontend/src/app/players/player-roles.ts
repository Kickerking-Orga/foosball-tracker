import { Component, computed, input } from '@angular/core';
import { Icon } from '../shared/icon';
import { percent } from '../core/format';
import type { Game, ScoutedPlayer } from '../core/models';
import { gameParts, roleIn } from '../core/player-data';
import { confirmedMidfieldPass, confirmedPass, isAttackShot } from '../vision/scouting';

export type Role = 'single' | 'attack' | 'defense';
export const roleNames: Record<Role, string> = {
  single: 'Einzel',
  attack: 'Doppel · Sturm',
  defense: 'Doppel · Abwehr',
};

function tally() {
  return { success: 0, total: 0 };
}

function add(count: ReturnType<typeof tally>, success: boolean) {
  count.total++;
  if (success) count.success++;
}

function group(role: Role, partnerId: string | null) {
  return {
    role,
    partnerId,
    games: new Set<string>(),
    midfield: tally(),
    attack: tally(),
    buildUp: tally(),
    direct: tally(),
    conceded: tally(),
  };
}

/** A swap changes the assignment of both the personal and shared actions. */
export function roleSegments(playerId: string, game: Game) {
  if (game.deleted) return [];
  return gameParts(game).flatMap(({ lineup, teams }) => {
    const player = roleIn(lineup, playerId);
    if (!player) return [];
    const { team, positions } = player;
    const role: Role = game.format === '1v1' ? 'single' : positions.attack ? 'attack' : 'defense';
    const partnerId =
      role === 'single'
        ? null
        : role === 'attack'
          ? lineup[`${team}DefenseId`]
          : lineup[`${team}AttackId`];
    return [{ team, teams, positions, role, partnerId }];
  });
}

export function rolesOf(playerId: string, games: Game[]) {
  const rows = new Map<string, ReturnType<typeof group>>();
  for (const game of games) {
    for (const { team, teams, positions, role, partnerId } of roleSegments(playerId, game)) {
      const key = role + ':' + (partnerId ?? '');
      const row = rows.get(key) ?? group(role, partnerId);
      row.games.add(game.id);
      for (const pass of teams[team].passes) {
        if (positions.attack && confirmedMidfieldPass(pass)) add(row.midfield, pass.success);
        if (pass.fromRod !== 'defense' || !confirmedPass(pass)) continue;
        if (pass.targetRod === 'midfield') add(row.buildUp, pass.success);
        if (pass.targetRod === 'attack') add(row.direct, pass.success);
      }
      if (positions.attack) {
        for (const shot of teams[team].shots ?? []) {
          if (isAttackShot(shot)) add(row.attack, shot.scored);
        }
      }
      if (positions.defense) {
        for (const shot of teams[team === 'home' ? 'away' : 'home'].shots ?? []) {
          add(row.conceded, shot.scored);
        }
      }
      rows.set(key, row);
    }
  }
  return [...rows.values()].map(({ games, ...row }) => ({ ...row, games: games.size }));
}

@Component({
  selector: 'app-player-roles',
  imports: [Icon],
  template: `
    @if (roles().length) {
      <section class="card stack">
        <h2><app-icon name="users" [size]="20" />Einzel und Doppel</h2>
        <p class="muted small">
          Im Doppel zählen 2 → 5 und 2 → 3 für das Duo in der jeweiligen Aufstellung. Bei einem
          Wechsel zählt das Spiel in beiden Rollen.
        </p>
        <div class="roles">
          @for (row of roles(); track $index) {
            <article>
              <header>
                <div class="row spread">
                  <strong>{{ names[row.role] }}</strong>
                  <span class="muted small"
                    >{{ row.games }} {{ row.games === 1 ? 'Spiel' : 'Spiele' }}</span
                  >
                </div>
                @if (row.role !== 'single') {
                  <span class="small">{{
                    row.partner ? 'mit ' + row.partner : 'Partner offen'
                  }}</span>
                }
              </header>
              <dl class="small">
                @for (item of row.figures; track item.label) {
                  <dt>{{ item.label }}</dt>
                  <dd>
                    @if (item.count.total) {
                      {{ item.count.success }}/{{ item.count.total }}
                      <strong>{{ percent(item.count.success, item.count.total) }}</strong>
                    } @else {
                      <span class="muted">Keine Daten</span>
                    }
                  </dd>
                }
              </dl>
            </article>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host:empty {
      display: none;
    }
    h2 {
      display: flex;
      gap: 0.6rem;
      align-items: center;
    }
    h2 .icon,
    header strong {
      color: var(--accent-strong);
    }
    .roles {
      display: grid;
      gap: 0.75rem;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    }
    article {
      background: var(--surface-sunken);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 0.8rem;
      overflow-wrap: anywhere;
      display: grid;
      grid-template-rows: subgrid;
      grid-row: span 2;
    }
    header {
      border-bottom: 1px solid var(--border);
      padding-bottom: 0.55rem;
    }
    p,
    h2,
    dd,
    dl {
      margin: 0;
    }
    dl {
      display: grid;
      align-content: start;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 0.45rem 0.5rem;
      color: var(--text-secondary);
    }
    dd {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    dd strong {
      display: inline-block;
      min-width: 3.6rem;
      color: var(--text);
    }
  `,
})
export class PlayerRoles {
  readonly playerId = input.required<string>();
  readonly players = input.required<ScoutedPlayer[]>();
  readonly games = input.required<Game[]>();

  protected readonly names = roleNames;
  protected readonly percent = percent;
  private readonly playerNames = computed(() => new Map(this.players().map((p) => [p.id, p.name])));
  protected readonly roles = computed(() =>
    rolesOf(this.playerId(), this.games()).map((row) => ({
      ...row,
      partner: row.partnerId && this.playerNames().get(row.partnerId),
      figures: [
        { label: 'Pass 2 → 5', count: row.buildUp },
        { label: 'Pass 2 → 3', count: row.direct },
        ...(row.role !== 'defense'
          ? [
              { label: 'Pass 5 → 3', count: row.midfield },
              { label: 'Tore je 3er-Schuss', count: row.attack },
            ]
          : []),
        ...(row.role !== 'attack' ? [{ label: 'Gegentore je Schuss', count: row.conceded }] : []),
      ],
    })),
  );
}
