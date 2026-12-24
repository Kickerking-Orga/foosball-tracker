import {GameVideoPanel} from './game-video';
import {ShotQuiz} from './shot-quiz';
import {AttackChains} from './attack-chains';
import {DefenceRhythm} from './defence-rhythm';
import {Component, computed, inject, input, signal} from '@angular/core';
import {Router, RouterLink} from '@angular/router';
import {formatDate} from '../core/format';
import type {GameFormat, GameLineup, GameSet, ReviewedLink, StoredGame} from '../core/models';
import {lineupAt} from '../core/player-data';
import {SceneService} from '../core/scene-service';
import {ScoutingStore} from '../core/scouting-store';
import {correctedScore, scoreOfSets} from '../live/score-keeper';
import {ScoutingReportView, type ScoutingView} from '../live/scouting-report-view';
import {gameNotes} from '../players/insights';
import {Icon} from '../shared/icon';
import {SetScores} from '../shared/set-scores';
import {TABLE} from '../vision/active-table';
import {scoutingReport} from '../vision/scouting';
import {ROD_NAMES, TEAM_LABELS, type RodRole, type Team} from '../vision/table';
import {editGameData, reviewItems, reviewLink, type ReviewEdit, type ReviewItem} from './game-review';
import {
  gameScenes,
  passLabel,
  playerAt,
  SCENE_KIND_LABELS,
  sceneClock,
  shotLabel,
  type SceneKind,
} from './scenes';

type Slot = keyof GameLineup;

const KIND_LABELS = {strength: 'Stärke', weakness: 'Schwäche'} as const;

/**
 * One analysed game: score and lineup can be corrected – the strengths and weaknesses found in
 * it then go to the right players –, both teams' statistics and what was found per player.
 */
@Component({
             selector: 'app-game-detail',
             imports: [RouterLink, Icon, ScoutingReportView, SetScores, GameVideoPanel, ShotQuiz, AttackChains, DefenceRhythm],
             template: `
               <main class="page stack">
                 <header class="page-header">
                   <h1>Spielbericht</h1>
                   <a routerLink="/games" class="link back-link">
                     <app-icon name="back" [size]="18"/>Spiele
                   </a>
                 </header>
                 @if (game(); as g) {
                   <section class="card stack">
                     <label class="field">
                       Spiel
                       <input type="text" maxlength="200" [value]="g.title" (change)="rename(g, $event)"/>
                     </label>
                     <p class="muted small">
                       {{ date(g.playedAt) }} · {{ g.format === '1v1' ? '1 gegen 1' : '2 gegen 2' }}
                     </p>
                     <div class="scoreboard" [attr.aria-label]="g.data.sets?.length ? 'Gewonnene Sätze' : 'Spielstand'">
                       @for (team of teams; track team; let last = $last) {
                         <div class="score-team">
                           <span class="small muted">{{ teamLabels[team] }}</span>
                           <div class="row">
                             @if (!g.data.sets?.length) {
                               <button
                                 type="button"
                                 class="icon-btn"
                                 [attr.aria-label]="'Tor ' + teamLabels[team] + ' abziehen'"
                                 (click)="score(g, team, -1)"
                               >
                                 −
                               </button>
                             }
                             <span class="score-value">{{ team === 'home' ? g.scoreHome : g.scoreAway }}</span>
                             @if (!g.data.sets?.length) {
                               <button
                                 type="button"
                                 class="icon-btn"
                                 [attr.aria-label]="'Tor ' + teamLabels[team]"
                                 (click)="score(g, team, 1)"
                               >
                                 +
                               </button>
                             }
                           </div>
                         </div>
                         @if (!last) {
                           <span class="score-colon">:</span>
                         }
                       }
                     </div>
                     @if (g.data.sets; as sets) {
                       <app-set-scores [sets]="sets" (changed)="changeSets(g, $event)"/>
                     }
                     <button type="button" class="link small" (click)="addSet(g)">Satz hinzufügen</button>
                     <div class="lineup">
                       @for (team of teams; track team) {
                         <div class="lineup-team stack">
                           <strong>{{ teamLabels[team] }}</strong>
                           @for (slot of slotsOf(g.format, team); track slot.key) {
                             <label class="field small">
                               {{ slot.label }}
                               <select
                                 [attr.aria-label]="teamLabels[team] + ' ' + slot.label"
                                 (change)="pick(g, slot.key, $event)"
                               >
                                 <option value="" [selected]="!g[slot.key]">– offen –</option>
                                 @for (player of store.players(); track player.id) {
                                   <option [value]="player.id" [selected]="player.id === g[slot.key]">
                                     {{ player.name }}
                                   </option>
                                 }
                               </select>
                             </label>
                           }
                         </div>
                       }
                     </div>
                     @if (g.data.segments?.length) {
                       <p class="muted small">
                         Aufstellung zu Spielbeginn · {{ g.data.segments!.length - 1 }}× Positionswechsel (bei
                         {{ swapTimes(g) }}); Statistik und Stärken/Schwächen gehen je Abschnitt an den, der
                         dort stand.
                       </p>
                     }
                   </section>

                   @if(g.data.video){<app-game-video [game]="g"/>}
                   <app-attack-chains [game]="g" (confirmLink)="setLink(g, $event)" (seek)="showAt(g, $event, 'Angriffsfolge', true)"/>
                   <app-defence-rhythm [game]="g" (seek)="showAt(g, $event, 'Abwehrrhythmus und Schussfenster', true)"/>
                   @if (g.data.video && store.videoIds().includes(g.id)) {
                     <details class="card report-control" #quiz (toggle)="quizOpen.set(quiz.open)">
                       <summary><app-icon name="target" [size]="20"/>Gegner lesen · Schüsse vorhersagen</summary>
                       @if (quizOpen()) {
                         <app-shot-quiz [game]="g"/>
                       }
                     </details>
                   }
                   <section class="card stack">
                     <h2>Erkannte Stärken & Schwächen</h2>
                     @if (found().length === 0) {
                       <p class="muted small">
                         Keine – dafür braucht es je Spieler genug Szenen (z. B. 5 Schüsse oder 20 s Abwehr)
                         und zugeordnete Spieler.
                       </p>
                     }
                     <ul class="note-list">
                       @for (note of found(); track note.id) {
                         <li [class]="'note-' + note.kind">
                           <span class="note-area">{{ kindLabels[note.kind] }} · {{ note.area }}</span>
                           <span>{{ note.text }}</span>
                           <a class="link small" [routerLink]="['/players', note.playerId]">{{
                               playerName(note.playerId)
                             }}</a>
                         </li>
                       }
                     </ul>
                   </section>

                   <section class="card stack">
                     <div class="segmented sub-nav">
                       @for (team of teams; track team) {
                         <button type="button" [class.active]="team === view()"
                           [attr.aria-pressed]="team === view()" (click)="view.set(team)">
                           {{ teamLabels[team] }}
                         </button>
                       }
                     </div>
                     <div class="segmented">
                       @for (option of aspects; track option.view) {
                         <button
                           type="button"
                           [class.active]="aspect() === option.view"
                           [attr.aria-pressed]="aspect() === option.view"
                           (click)="aspect.set(option.view)"
                         >
                           {{ option.label }}
                         </button>
                       }
                     </div>
                     @if (reports(); as r) {
                       <app-scouting-report [report]="r[view()]" [view]="aspect()"/>
                     }
                   </section>

                   <section class="card stack">
                     <div class="row spread">
                       <h2>Szenen</h2>
                       @if (review().length > 0) {
                         <button
                           type="button"
                           class="chip"
                           [class.active]="reviewing()"
                           [attr.aria-pressed]="reviewing()"
                           (click)="reviewing.set(!reviewing())"
                         >
                           Nachbearbeiten
                         </button>
                       }
                     </div>
                     @if (reviewing()) {
                       <p class="muted small">
                         Erkannte Schüsse und Pässe prüfen: ansehen, dann Stange oder Tor korrigieren oder
                         löschen, was keiner war. Das ändert Statistik und Stärken/Schwächen; „Tor“ zählt auch
                         den Spielstand mit.
                       </p>
                       <ul class="scene-list review-list">
                         @for (item of review(); track item.kind + item.team + item.time) {
                           <li>
                             <span class="muted">{{ clock(g, item.time) }}</span>
                             <span>
                    {{ itemLabel(item) }}
                               <span class="muted small">
                      · {{
                                   teamLabels[item.team]
                                 }}{{ itemPlayer(g, item) ? ' · ' + playerName(itemPlayer(g, item)!) : '' }}
                    </span>
                  </span>
                             <span class="row review-actions">
                    @if (sceneService.canShow(g.id, item.time, g.data.video)) {
                      <button type="button" class="link small" (click)="showAt(g, item.time, itemLabel(item))">
                        ansehen
                      </button>
                    }
                               @if (item.shot; as shot) {
                                 <select aria-label="Stange" (change)="setRole(g, item, $event)">
                        @for (role of roles; track role) {
                          <option [value]="role" [selected]="role === (shot.role ?? 'attack')">
                            {{ rodNames[role] }}
                          </option>
                        }
                      </select>
                                 <label class="switch">
                        <input
                          type="checkbox"
                          [checked]="shot.scored"
                          (change)="setGoal(g, item, checked($event))"
                        />
                        <span>Tor</span>
                      </label>
                               }
                               @if (item.pass; as pass) {
                                 @if (pass.inferred || pass.outcome === 'unseen') {
                                   <button type="button" class="link"
                                     (click)="revise(g, item, {action:'success', success:pass.success})">
                                     {{ pass.success ? 'Annahme bestätigen' : 'Fehlpass bestätigen' }}
                                   </button>
                                 }
                                 <label class="switch">
                        <input
                          type="checkbox"
                          [checked]="pass.success"
                          (change)="
                            revise(g, item, { action: 'success', success: checked($event) })
                          "
                        />
                        <span>angekommen</span>
                      </label>
                               }
                               <button
                                 type="button"
                                 class="icon-btn ghost"
                                 [attr.aria-label]="
                        item.kind === 'shot' ? 'Kein Schuss – löschen' : 'Kein Pass – löschen'
                      "
                                 (click)="revise(g, item, { action: 'remove' })"
                               >
                      <app-icon name="trash" [size]="18"/>
                    </button>
                  </span>
                           </li>
                         }
                       </ul>
                     } @else if (allScenes().length === 0) {
                       <p class="muted small">
                         Keine Szenen gespeichert – Spiele, die vor dieser Funktion analysiert wurden, haben
                         keine Zeitpunkte.
                       </p>
                     } @else {
                       <div class="chips wrap">
                         @for (kind of sceneKinds(); track kind.kind) {
                           <button
                             type="button"
                             class="chip"
                             [class.active]="sceneFilter() === kind.kind"
                             [attr.aria-pressed]="sceneFilter() === kind.kind"
                             (click)="sceneFilter.set(sceneFilter() === kind.kind ? null : kind.kind)"
                           >
                             {{ kind.label }} ({{ kind.count }})
                           </button>
                         }
                       </div>
                       @if (!g.data.video) {
                         <p class="muted small">
                           Live analysiert, ohne Video: ansehen lassen sich die Szenen, die ein beim Beobachten
                           gespeicherter Clip zeigt (Tore, Markierungen).
                         </p>
                       }
                       <ul class="scene-list match-scenes">
                         @for (scene of scenes(); track scene.time + scene.kind + scene.label) {
                           <li>
                             <span class="muted">{{ clock(g, scene.time) }}</span>
                             <span>
                    {{ scene.label }}
                               <span class="muted small">
                      · {{
                                   scene.team ? teamLabels[scene.team] : 'ohne Team'
                                 }}{{ scene.playerId ? ' · ' + playerName(scene.playerId) : '' }}
                    </span>
                  </span>
                             <span class="scene-actions">
                               @if (sceneService.canShow(g.id, scene.time, g.data.video)) {
                                 <button type="button" class="link small"
                                   [attr.aria-label]="'Szene bei ' + clock(g,scene.time) + ' ansehen'"
                                   (click)="showAt(g, scene.time, scene.label)">
                                   ansehen
                                 </button>
                               }
                               @if (scene.practice) {
                                 <a class="link small" routerLink="/training"
                                   [queryParams]="{game:g.id, at:scene.time, team:scene.team, kind:scene.kind}"
                                   [attr.aria-label]="'Szene bei ' + clock(g,scene.time) + ' trainieren'">
                                   trainieren
                                 </a>
                               }
                             </span>
                           </li>
                         }
                       </ul>
                     }
                   </section>

                   <button type="button" class="danger" (click)="remove(g)">Spiel löschen</button>
                 } @else {
                   <p role="status" class="card">
                     Spiel auf diesem Gerät nicht gefunden. Prüfe unter
                     <a routerLink="/account">Konto</a>, ob deine Spiele synchronisiert sind.
                   </p>
                 }
               </main>
             `,
           })
export class GameDetail {
  readonly id = input.required<string>();

  protected readonly store = inject(ScoutingStore);
  protected readonly sceneService = inject(SceneService);
  private readonly router = inject(Router);
  protected readonly teams: Team[] = ['home', 'away'];
  protected readonly teamLabels = TEAM_LABELS;
  protected readonly kindLabels = KIND_LABELS;
  protected readonly view = signal<Team>('home');
  protected readonly quizOpen = signal(false);
  protected readonly aspect = signal<ScoutingView>('shots');
  protected readonly aspects: { view: ScoutingView; label: string }[] = [
    {view: 'shots', label: 'Schüsse 3er'},
    {view: 'passes', label: 'Pässe 5 → 3'},
    {view: 'goalie', label: 'Torwart & Lücken'},
  ];
  protected readonly date = (iso: string) => formatDate(iso.slice(0, 10));

  protected readonly game = computed(() => this.store.games().find((g) => g.id === this.id()));
  protected readonly reports = computed(() => {
    const game = this.game();
    if (!game) {
      return null;
    }
    return {
      home: scoutingReport(game.data.teams.home, TABLE),
      away: scoutingReport(game.data.teams.away, TABLE),
    };
  });
  protected readonly sceneFilter = signal<SceneKind | null>(null);
  protected readonly allScenes = computed(() => {
    const game = this.game();
    return game ? gameScenes(game) : [];
  });
  protected readonly sceneKinds = computed(() =>
                                             (Object.keys(SCENE_KIND_LABELS) as SceneKind[])
                                               .map((kind) => ({
                                                 kind,
                                                 label: SCENE_KIND_LABELS[kind],
                                                 count: this.allScenes().filter((s) => s.kind === kind).length,
                                               }))
                                               .filter((k) => k.count > 0),
  );
  protected readonly scenes = computed(() => {
    const filter = this.sceneFilter();
    return filter ? this.allScenes().filter((s) => s.kind === filter) : this.allScenes();
  });
  protected readonly clock = sceneClock;

  protected readonly reviewing = signal(false);
  protected readonly review = computed(() => {
    const game = this.game();
    return game ? reviewItems(game.data) : [];
  });
  protected readonly roles: RodRole[] = ['goalie', 'defense', 'midfield', 'attack'];
  protected readonly rodNames = ROD_NAMES;

  protected readonly found = computed(() =>
                                        this.store.notes().filter((n) => n.gameId === this.id()),
  );

  protected slotsOf(format: GameFormat, team: Team): { key: Slot; label: string }[] {
    if (format === '1v1') {
      return [{key: team === 'home' ? 'homeAttackId' : 'awayAttackId', label: 'Spieler'}];
    }
    return team === 'home'
           ? [
        {key: 'homeAttackId', label: 'Stürmer'},
        {key: 'homeDefenseId', label: 'Abwehr'},
      ]
           : [
        {key: 'awayAttackId', label: 'Stürmer'},
        {key: 'awayDefenseId', label: 'Abwehr'},
      ];
  }

  protected async setLink(game: StoredGame, link: ReviewedLink & {confirmed: boolean}) {
    await this.store.reviseGame(game.id, reviewLink(game.data, link));
  }

  protected showAt(game: StoredGame, time: number, label: string, exact = false): void {
    void this.sceneService.show({gameId: game.id, video: game.data.video, time, label, exact});
  }

  protected itemLabel(item: ReviewItem): string {
    return item.shot ? shotLabel(item.shot) : passLabel(item.pass!);
  }

  /** The player at the rod that shot or passed, as the lineup stood then. */
  protected itemPlayer(game: StoredGame, item: ReviewItem): string | null {
    const role = item.shot ? (item.shot.role ?? 'attack') : (item.pass?.fromRod ?? 'midfield');
    return playerAt(lineupAt(game, item.time), item.team, role);
  }

  protected setRole(game: StoredGame, item: ReviewItem, event: Event): void {
    const role = (event.target as HTMLSelectElement).value as RodRole;
    void this.revise(game, item, {action: 'role', role});
  }

  /** A goal more or less also changes the score. */
  protected setGoal(game: StoredGame, item: ReviewItem, scored: boolean): void {
    void this.revise(game, item, {action: 'goal', scored}, scored ? 1 : -1);
  }

  /** A removed goal is taken off the score as well. */
  protected async revise(
    game: StoredGame,
    item: ReviewItem,
    edit: ReviewEdit,
    goals = edit.action === 'remove' && item.shot?.scored ? -1 : 0,
  ): Promise<void> {
    const data = editGameData(game.data, item, edit);
    const {sets, score: patch} = goals
      ? correctedScore(game, item.team, item.time, goals)
      : {score: {}};
    if (sets) data.sets = sets;
    await this.store.reviseGame(game.id, data, patch);
    await this.store.replaceGameNotes(game.id, gameNotes({...game, ...patch, data}, TABLE));
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  /** "3:12, 7:40": when positions were swapped. */
  protected swapTimes(game: StoredGame): string {
    return (game.data.segments ?? [])
      .slice(1)
      .map((s) => sceneClock(game, s.from))
      .join(', ');
  }

  protected playerName(id: string): string {
    return this.store.player(id)?.name ?? '?';
  }

  protected rename(game: StoredGame, event: Event): void {
    const title = (event.target as HTMLInputElement).value.trim();
    if (title) {
      void this.store.updateGame(game.id, {title});
    }
  }

  protected score(game: StoredGame, team: Team, delta: number): void {
    const key = team === 'home' ? 'scoreHome' : 'scoreAway';
    void this.store.updateGame(game.id, {[key]: Math.max(0, Math.min(99, game[key] + delta))});
  }

  protected async changeSets(game: StoredGame, sets: GameSet[]): Promise<void> {
    await this.store.reviseGame(
      game.id,
      {...game.data, sets: sets.length ? sets : undefined},
      scoreOfSets(sets),
    );
  }

  /** The goals counted so far become the first set. */
  protected addSet(game: StoredGame): Promise<void> {
    const {sets = [{home: game.scoreHome, away: game.scoreAway, time: 0}]} = game.data;
    return this.changeSets(game, [...sets, {home: 0, away: 0, time: sets.at(-1)?.time ?? 0}]);
  }

  /** In 1 gegen 1 the player stands for attack and defence of the team. */
  protected async pick(game: StoredGame, slot: Slot, event: Event): Promise<void> {
    const id = (event.target as HTMLSelectElement).value || null;
    const patch: Partial<GameLineup> = {[slot]: id};
    if (game.format === '1v1') {
      if (slot === 'homeAttackId') {
        patch.homeDefenseId = id;
      }
      if (slot === 'awayAttackId') {
        patch.awayDefenseId = id;
      }
    }
    await this.store.updateGame(game.id, patch);
    const updated = {...game, ...patch};
    await this.store.replaceGameNotes(game.id, gameNotes(updated, TABLE));
  }

  protected async remove(game: StoredGame): Promise<void> {
    if (
      !confirm(`Spiel „${game.title}“ löschen? Die darin erkannten Stärken und Schwächen auch.`)
    ) {
      return;
    }
    await this.store.deleteGame(game.id);
    await this.router.navigate(['/games']);
  }
}
