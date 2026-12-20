import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Game, ScoutedPlayer } from '../core/models';
import { SceneService } from '../core/scene-service';
import { ScoutingStore } from '../core/scouting-store';
import { sceneClock } from '../games/scenes';
import { DEFENCES, DRILLS, type Drill, type TrainingConfig } from '../training/training';
import { confirmedMidfieldPass, confirmedPass, isAttackShot } from '../vision/scouting';
import type { Team } from '../vision/table';
import { roleNames, roleSegments, type Role } from './player-roles';

interface Focus {
  drill: Drill;
  role: Role;
  partner: string | null;
  team: Team;
  total: number;
  misses: { game: Game; time?: number }[];
  bounced: number;
  recovered: number;
}

/**
 * Rank repeated problems by their share among comparable actions, not by raw
 * volume. A defended shot may be well placed. Only a wide shot is evidence for
 * an accuracy drill. Use the actual receiving partner for doubles handoffs.
 */
export function practicePlan(player: Pick<ScoutedPlayer, 'id' | 'position'>, games: Game[]) {
  const groups = new Map<string, Focus>();
  const recent = games
    .filter((g) => !g.deleted)
    .sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
  let seen = 0;
  for (const game of recent) {
    const parts = roleSegments(player.id, game);
    if (!parts.length) continue;
    if (++seen > 5) break;
    for (const { team, teams, positions, role, partnerId } of parts) {
      function attempt(drill: Drill, missed: boolean, time?: number) {
        const partner = role === 'defense' ? partnerId : null;
        const key = [role, drill, partner].join(':');
        const row: Focus = groups.get(key) ?? {
          drill,
          role,
          partner,
          team,
          total: 0,
          misses: [],
          bounced: 0,
          recovered: 0,
        };
        row.total++;
        if (missed) row.misses.push({ game, time });
        groups.set(key, row);
        return row;
      }
      for (const p of teams[team].passes) {
        if (!confirmedPass(p)) continue;
        let drill: Drill;
        if (positions.attack && confirmedMidfieldPass(p)) drill = '5-3';
        else if (positions.defense && p.fromRod === 'defense' && p.targetRod === 'midfield')
          drill = '2-5';
        else if (positions.defense && p.fromRod === 'defense' && p.targetRod === 'attack')
          drill = '2-3';
        else continue;
        const row = attempt(drill, !p.success, p.time);
        if (!p.success && p.returnedFromAttack && drill !== '2-5') row.bounced++;
        if (!p.success && p.outcome === 'recovered') row.recovered++;
      }
      if (positions.attack) {
        for (const shot of teams[team].shots ?? []) {
          if (!shot.estimated && isAttackShot(shot))
            attempt('shot', !shot.scored && shot.zone === null, shot.time);
        }
      }
    }
  }
  const eligible = [...groups.values()].filter((g) => g.total >= 5);
  const focus = eligible
    .filter((g) => g.misses.length / g.total >= 0.3)
    .sort((a, b) => b.misses.length / b.total - a.misses.length / a.total || b.total - a.total)[0];
  const drill: Drill = focus?.drill ?? (player.position === 'defense' ? '2-5' : '5-3');
  const catching = (focus?.bounced ?? 0) >= 2;
  const recovery = (focus?.recovered ?? 0) >= 2;
  const block = (defence: TrainingConfig['defence'], task: string) => ({
    task,
    label: DEFENCES[defence],
    params: {
      player: player.id,
      partner: focus?.partner ?? null,
      drill,
      count: 10,
      defence,
      team: focus?.team ?? 'home',
      target: 'middle',
    },
  });
  const first =
    drill === 'shot'
      ? block('none', 'Ziele aus derselben Ausgangslage auf die Mitte.')
      : catching || !focus
        ? block('none', 'Spiele langsam auf dieselbe Figur und stoppe den Ball.')
        : block('fixed', 'Spiele abwechselnd über Bande und durch die Innenbahn.');
  const next =
    drill === 'shot'
      ? block('fixed', 'Lass die Mitte offen und wiederhole das Ziel aus der Bewegung.')
      : !focus
        ? block('fixed', 'Wähle die freie Bahn und sichere die Annahme.')
        : block(
            'active',
            recovery
              ? 'Sichere den zweiten Ball nach einem Block und wechsle dann den Passweg.'
              : 'Wähle bei wechselnder Deckung den freien Weg und sichere die Annahme.',
          );
  return { focus, drill, enough: eligible.length > 0, blocks: [first, next] };
}

@Component({
  selector: 'app-training-plan',
  imports: [RouterLink],
  template: `
    @let plan = suggestion();
    <section class="card stack">
      <div class="row spread">
        <h2>Dein nächstes Training</h2>
        <strong>{{ drills[plan.drill] }}</strong>
      </div>
      @if (plan.focus; as focus) {
        <p>
          <strong
            >{{ roles[focus.role] }}
            @if (focus.partner && store.player(focus.partner); as partner) {
              mit {{ partner.name }}
            }
          </strong>
          · {{ focus.misses.length }} von {{ focus.total }}
          {{ focus.drill === 'shot' ? 'Schüssen gingen am Tor vorbei.' : 'Pässen kamen nicht an.' }}
          @if (focus.bounced >= 2) {
            Bei {{ focus.bounced }} sprang der Ball von der Drei zurück.
          }
          @if (focus.recovered >= 2) {
            Bei {{ focus.recovered }} blieb der Ball im eigenen Team.
          }
        </p>
        <div class="row small">
          @for (example of focus.misses.slice(0, 2); track $index) {
            <a [routerLink]="['/games', example.game.id]">
              {{ example.game.title }}
              @if (example.time !== undefined) {
                · {{ clock(example.game, example.time) }}
              }
            </a>
            @if (
              example.time !== undefined &&
              scenes.canShow(example.game.id, example.time, example.game.data.video)
            ) {
              <button
                type="button"
                class="link"
                (click)="
                  scenes.show({
                    gameId: example.game.id,
                    time: example.time,
                    video: example.game.data.video,
                    label: drills[plan.drill],
                  })
                "
              >
                Szene ansehen
              </button>
            }
          }
        </div>
        <p class="muted small">
          Höchster Anteil an Fehlpässen oder Schüssen neben das Tor in den letzten fünf Spielen. Ab
          fünf gewerteten Aktionen und 30 % je Übung und Rolle.
        </p>
      } @else {
        <p class="muted small">
          {{
            plan.enough
              ? 'Keine der auswertbaren Übungen erreicht in den letzten fünf Spielen 30 % Fehlpässe oder Schüsse neben das Tor.'
              : 'Für eine Empfehlung braucht es fünf auswertbare Aktionen derselben Übung und Rolle in den letzten fünf Spielen.'
          }}
          Probiere diese Grundübung.
        </p>
      }
      <ol>
        @for (block of plan.blocks; track $index) {
          <li>
            <div class="row spread">
              <div>
                <strong>{{ $index + 1 }} · {{ block.label }}</strong>
                <p class="small">{{ block.task }}</p>
              </div>
              <a class="button small" routerLink="/training" [queryParams]="block.params"
                >{{ block.params.count }} Versuche starten</a
              >
            </div>
          </li>
        }
      </ol>
    </section>
  `,
  styles: `
    h2,
    p,
    ol {
      margin: 0;
    }
    ol {
      padding: 0;
      list-style: none;
      display: grid;
      gap: 0.5rem;
    }
    li {
      background: var(--surface-sunken);
      border-radius: var(--radius-sm);
      padding: 0.65rem;
    }
    li .row div {
      flex: 1 1 14rem;
    }
    section {
      overflow-wrap: anywhere;
    }
  `,
})
export class TrainingPlan {
  readonly player = input.required<ScoutedPlayer>();
  protected readonly store = inject(ScoutingStore);
  protected readonly scenes = inject(SceneService);
  protected readonly roles = roleNames;
  protected readonly drills = DRILLS;
  protected readonly clock = sceneClock;
  protected readonly suggestion = computed(() => practicePlan(this.player(), this.store.games()));
}
