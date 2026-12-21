import {Component, computed, inject, input} from '@angular/core';
import {Router, RouterLink} from '@angular/router';
import {formatDate, formatNumber} from '../core/format';
import type {GameVideo, PlayerPosition, StoredRecording} from '../core/models';
import {gameRole} from '../core/player-data';
import {ScoutingStore} from '../core/scouting-store';
import {ScoutingReportView, type ScoutingView} from '../live/scouting-report-view';
import {Icon} from '../shared/icon';
import {TrainingHistory} from '../training/training-history';
import {TABLE} from '../vision/active-table';
import {scoutingReport} from '../vision/scouting';
import {TEAM_LABELS} from '../vision/table';
import {findInsights} from './insights';
import {PlayerNotes} from './player-notes';
import {PlayerRoles} from './player-roles';
import {gameFigures, ratings, START_RATING} from './player-stats';
import {observedTime, playerHeadline, POSITION_LABELS} from './player-summary';
import {SavesMap} from './saves-map';
import {TrendChart} from './trend-chart';
import {TrainingPlan} from './training-plan';
import {SceneService} from '../core/scene-service';
import {sceneClock} from '../games/scenes';

interface MarkerScene {
  key: string;
  gameId: string;
  game: string;
  clock: string;
  time: number;
  label: string;
  video: GameVideo | undefined;
}

/** Sections in the order that matters for the position; the rest follows below. */
const SECTIONS: Record<PlayerPosition, { view: ScoutingView; title: string }[]> = {
  attack: [
    {view: 'shots', title: 'Schüsse der 3er'},
    {view: 'passes', title: 'Pässe 5 → 3'},
    {view: 'goalie', title: 'Abwehr (wenn er hinten spielt)'},
  ],
  defense: [
    {view: 'goalie', title: 'Torwart und 2er'},
    {view: 'shots', title: 'Schüsse der 3er (wenn er vorne spielt)'},
    {view: 'passes', title: 'Pässe 5 → 3 (wenn er vorne spielt)'},
  ],
};

/**
 * One player: strengths and weaknesses, statistics from all their games and recordings, and the
 * games and recordings themselves.
 */
@Component({
             selector: 'app-player-detail',
             imports: [RouterLink, Icon, ScoutingReportView, PlayerNotes, TrendChart, SavesMap, TrainingPlan, TrainingHistory, PlayerRoles],
             template: `
               <main class="page stack">
                 <header class="page-header">
                   <h1>Spielerprofil</h1>
                   <a routerLink="/players" class="link back-link">
                     <app-icon name="back" [size]="18"/>Spieler
                   </a>
                 </header>
                 @if (player(); as p) {
                   <section class="card stack">
                     <label class="field">
                       Name
                       <input type="text" maxlength="60" [value]="p.name" (change)="rename($event)"/>
                     </label>
                     <div class="field">
                       Position
                       <div class="segmented">
                         @for (position of positions; track position) {
                           <button
                             type="button"
                             [class.active]="p.position === position"
                             [attr.aria-pressed]="p.position === position"
                             (click)="store.updatePlayer(p.id, { position })"
                           >
                             {{ positionLabels[position] }}
                           </button>
                         }
                       </div>
                     </div>
                     <p class="small">{{ headline() }}</p>
                     <p class="small">
                       Wertung <strong>{{ formatNumber(rating(), 0) }}</strong>
                       @if (holdLine(); as line) {
                         · {{ line }}
                       }
                     </p>
                     <p class="muted small">
                       {{ games().length }} {{ games().length === 1 ? 'Spiel' : 'Spiele' }} ·
                       {{ recordings().length }} {{ recordings().length === 1 ? 'Aufnahme' : 'Aufnahmen' }} ·
                       {{ observed(report()?.seconds ?? 0) }} Abwehr · {{ report()?.shots ?? 0 }} Schüsse der
                       3er · {{ report()?.passes ?? 0 }} Pässe
                     </p>
                     <div class="row">
                       <a class="button" [routerLink]="['/players', p.id, 'briefing']">
                         <app-icon name="target" [size]="18"/>
                         Gegner-Briefing
                       </a>
                       <a class="button" routerLink="/players/compare" [queryParams]="{ a: p.id }">
                         <app-icon name="users" [size]="18"/>
                         Vergleichen
                       </a>
                     </div>
                   </section>

                   <app-training-plan [player]="p"/>
                   <app-training-history [playerId]="p.id"/>
                   <app-player-roles [playerId]="p.id" [players]="store.players()" [games]="store.games()"/>
                   <app-player-notes [playerId]="p.id" [overall]="insights()"/>

                   <section class="card stack">
                     <h2>Verlauf</h2>
                     <app-trend-chart [rows]="trend()"/>
                   </section>

                   @if (markers().length > 0) {
                     <section class="card stack">
                       <h2>Markierungen</h2>
                       @for (group of markers(); track group.label) {
                         <details>
                           <summary>
                             <strong>{{ group.label }}</strong>
                             <span class="muted small"> · {{ group.scenes.length }}×</span>
                           </summary>
                           <ul class="scene-list">
                             @for (scene of group.scenes; track scene.key) {
                               <li>
                                 <span class="muted">{{ scene.clock }}</span>
                                 <span>{{ scene.game }}</span>
                                 @if (scenes.canShow(scene.gameId, scene.time, scene.video)) {
                                   <button type="button" class="link small" (click)="show(scene)">
                                     ansehen
                                   </button>
                                 } @else {
                                   <span class="muted small">live</span>
                                 }
                               </li>
                             }
                           </ul>
                         </details>
                       }
                     </section>
                   }

                   @if (againstShots().length > 0) {
                     <section class="card stack">
                       <h2>Wo er hält und wo nicht</h2>
                       <app-saves-map [shots]="againstShots()"/>
                     </section>
                   }

                   @if (report(); as r) {
                     @for (section of sections(); track section.view; let first = $first) {
                       @if (first) {
                         <section class="card stack">
                           <h2>{{ section.title }}</h2>
                           <app-scouting-report [report]="r" [view]="section.view"/>
                         </section>
                       } @else {
                         <details class="card">
                           <summary>{{ section.title }}</summary>
                           <div class="stack details-body">
                             <app-scouting-report [report]="r" [view]="section.view"/>
                           </div>
                         </details>
                       }
                     }
                   } @else {
                     <p class="muted">
                       Noch keine Spielstatistik. Öffne die <a routerLink="/">Live-Analyse</a>
                       und ordne {{ p.name }} unter „Spiel aufnehmen“ eine Position zu. Lade ein
                       Video oder beobachte das Spiel live und speichere es anschließend.
                     </p>
                   }

                   <section class="card stack">
                     <h2>Spiele</h2>
                     @if (games().length === 0) {
                       <p class="muted">Keine.</p>
                     }
                     <ul class="saved-list">
                       @for (game of games(); track game.game.id) {
                         <li>
                           <a class="link" [routerLink]="['/games', game.game.id]">
                             <strong>{{ game.game.title }}</strong>
                           </a>
                           <span class="muted small">
                  {{ date(game.game.playedAt) }} · {{ game.game.scoreHome }}:{{
                               game.game.scoreAway
                             }}
                             · {{ teamLabels[game.team] }} {{ game.position }}
                </span>
                         </li>
                       }
                     </ul>
                   </section>

                   <section class="card stack">
                     <h2>Ältere Aufnahmen (einzelnes Team)</h2>
                     @if (recordings().length === 0) {
                       <p class="muted">Keine.</p>
                     }
                     <ul class="saved-list">
                       @for (recording of recordings(); track recording.id) {
                         <li>
                <span>
                  <strong>{{ recording.title }}</strong>
                  <span class="muted small">
                    {{ date(recording.savedAt) }} · {{ teamLabels[recording.team] }} ·
                    {{ formatNumber(recording.data.seconds, 0) }} s ·
                    {{ recording.data.passes.length }} Pässe ·
                    {{ recording.data.shots?.length ?? 0 }} Schüsse
                  </span>
                </span>
                           <span class="row">
                  <select
                    aria-label="Anderem Spieler zuordnen"
                    (change)="assign(recording, $event)"
                  >
                    @for (other of store.players(); track other.id) {
                      <option [value]="other.id" [selected]="other.id === p.id">
                        {{ other.name }}
                      </option>
                    }
                    <option value="">– nicht zugeordnet –</option>
                  </select>
                  <button
                    type="button"
                    class="icon-btn ghost"
                    aria-label="Aufnahme löschen"
                    (click)="deleteRecording(recording)"
                  >
                    <app-icon name="trash" [size]="18"/>
                  </button>
                </span>
                         </li>
                       }
                     </ul>
                   </section>

                   <section class="card stack">
                     <h2>Datenschutz</h2>
                     <p class="muted small">
                       Die Auskunft enthält Notizen, Aufnahmedaten, lokale Trainingsdaten und aus jedem
                       Spiel die eigenen Stangen und Markierungen. Videos sind separat gespeichert.
                       Löschen entfernt den Spieler mit Aufnahmen, Stärken, Schwächen und Markierungen,
                       auch auf dem Server und bei Teammitgliedern. In Spielen wird seine Position „offen“.
                       Lokale Trainingsserien mit dieser Person werden samt Videos gelöscht, auch im Doppel.
                     </p>
                     <div class="row">
                       <button type="button" (click)="exportPlayer(p.id, p.name)">
                         <app-icon name="save" [size]="18"/>
                         Daten exportieren
                       </button>
                       <button type="button" class="danger" (click)="deletePlayer(p.id, p.name)">
                         Spieler vollständig löschen
                       </button>
                     </div>
                   </section>
                 } @else {
                   <p role="status" class="card">
                     Spieler auf diesem Gerät nicht gefunden. Prüfe unter
                     <a routerLink="/account">Konto</a>, ob deine Spieler synchronisiert sind.
                   </p>
                 }
               </main>
             `,
           })
export class PlayerDetail {
  readonly id = input.required<string>();

  protected readonly store = inject(ScoutingStore);
  private readonly router = inject(Router);
  protected readonly positions: PlayerPosition[] = ['attack', 'defense'];
  protected readonly positionLabels = POSITION_LABELS;
  protected readonly teamLabels = TEAM_LABELS;
  protected readonly formatNumber = formatNumber;
  protected readonly observed = observedTime;
  protected readonly date = (iso: string) => formatDate(iso.slice(0, 10));

  protected readonly scenes = inject(SceneService);
  protected readonly player = computed(() => this.store.players().find((p) => p.id === this.id()));
  protected readonly rating = computed(
    () => ratings(this.store.games()).get(this.id())?.rating ?? START_RATING,
  );
  protected readonly trend = computed(() =>
                                        gameFigures(this.id(), this.store.gamesOf(this.id()), TABLE),
  );
  /** The other teams' shots in the games the player defended. */
  protected readonly againstShots = computed(() => {
    this.store.games();
    return this.store.opponentProfile(this.id())?.shots ?? [];
  });
  protected readonly holdLine = computed(() => {
    const r = this.report();
    const parts = [
      r?.avgHoldShot != null
      ? `wartet an der 3er Ø ${formatNumber(r.avgHoldShot)} s bis zum Schuss`
      : '',
      r?.avgHoldPass != null ? `an der 5er Ø ${formatNumber(r.avgHoldPass)} s bis zum Pass` : '',
    ];
    return parts.filter(Boolean).join(', ');
  });
  /** Moments marked by hand for this player, by label. */
  protected readonly markers = computed(() => {
    const groups = new Map<string, { label: string; scenes: MarkerScene[] }>();
    for (const game of this.store.gamesOf(this.id())) {
      for (const marker of game.data.markers ?? []) {
        if (marker.playerId !== this.id()) {
          continue;
        }
        const group = groups.get(marker.label) ?? {label: marker.label, scenes: []};
        group.scenes.push({
                            key: `${game.id}-${marker.time}`,
                            gameId: game.id,
                            game: game.title,
                            clock: sceneClock(game, marker.time),
                            time: marker.time,
                            label: marker.label,
                            video: game.data.video,
                          });
        groups.set(marker.label, group);
      }
    }
    return [...groups.values()].sort((a, b) => b.scenes.length - a.scenes.length);
  });
  protected readonly recordings = computed(() => {
    this.store.recordings();
    return this.store.recordingsOf(this.id());
  });
  protected readonly games = computed(() => {
    this.store.games();
    return this.store.gamesOf(this.id()).map((game) => {
      const role = gameRole(game, this.id())!;
      const {attack, defense} = role.positions;
      const position = attack && defense ? 'alle Stangen' : attack ? 'Sturm' : 'Abwehr';
      return {game, team: role.team, position};
    });
  });
  /** All games and recordings added up, for the rods the player played. */
  private readonly data = computed(() => {
    this.store.recordings();
    this.store.games();
    return this.store.profile(this.id());
  });
  protected readonly report = computed(() => {
    const data = this.data();
    return data ? scoutingReport(data, TABLE) : null;
  });
  protected readonly insights = computed(() => {
    const data = this.data();
    if (!data) {
      return [];
    }
    const position = this.player()?.position ?? 'attack';
    const roles = this.games().map((g) => gameRole(g.game, this.id())!.positions);
    const positions = {
      attack: position === 'attack' || roles.some((r) => r.attack),
      defense: position === 'defense' || roles.some((r) => r.defense),
    };
    return findInsights(data, positions, this.store.opponentProfile(this.id()), TABLE);
  });
  protected readonly sections = computed(() => SECTIONS[this.player()?.position ?? 'attack']);
  protected readonly headline = computed(() =>
                                           playerHeadline(this.report(), this.player()?.position ?? 'attack'),
  );

  protected show(scene: MarkerScene): void {
    void this.scenes.show(scene);
  }

  protected rename(event: Event): void {
    const name = (event.target as HTMLInputElement).value.trim();
    if (name) {
      void this.store.updatePlayer(this.id(), {name});
    }
  }

  protected assign(recording: StoredRecording, event: Event): void {
    void this.store.assign(recording.id, (event.target as HTMLSelectElement).value || null);
  }

  protected deleteRecording(recording: StoredRecording): void {
    if (confirm(`Aufnahme „${recording.title}“ löschen?`)) {
      void this.store.deleteRecording(recording.id);
    }
  }

  /** Downloads everything about the player as a JSON file. */
  protected exportPlayer(id: string, name: string): void {
    const data = this.store.exportPlayer(id);
    if (!data) {
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `spieler-${fileName(name)}-${data.exportedAt.slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  protected async deletePlayer(id: string, name: string): Promise<void> {
    if (
      !confirm(
        `„${name}“ vollständig löschen? Weg sind der Spieler, seine Aufnahmen, Stärken, Schwächen ` +
        `und Markierungen sowie alle lokalen Trainingsserien mit dieser Person samt Videos. ` +
        `In Spielen wird seine Position „offen“, Ergebnis und Statistik ` +
        `bleiben. Das lässt sich nicht rückgängig machen – vorher „Daten exportieren“, wenn ` +
        `die Daten noch gebraucht werden.`,
      )
    ) {
      return;
    }
    await this.store.deletePlayer(id);
    await this.router.navigate(['/players']);
  }
}

/** A name as part of a file name: letters, digits and dashes. */
function fileName(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'spieler'
  );
}
