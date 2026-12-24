import {Component, computed, inject, input, linkedSignal, signal} from '@angular/core';
import {RouterLink} from '@angular/router';
import {formatNumber} from '../core/format';
import type {GameFormat, GameLineup, PlayerPosition} from '../core/models';
import {ScoutingStore} from '../core/scouting-store';
import {POSITION_LABELS} from '../players/player-summary';
import {Icon} from '../shared/icon';
import {SetScores} from '../shared/set-scores';
import {TEAM_LABELS, type TableProfile, type Team} from '../vision/table';
import {saveAnalysedGame, type GameAnalysis} from './game-analysis';
import {ScoutingReportView, type ScoutingView} from './scouting-report-view';
import {ShotStatistics} from './shot-statistics';

type Slot = keyof GameLineup;
type PanelView = Team | 'shots';

const FORMAT_LABELS: Record<GameFormat, string> = {'2v2': '2 gegen 2', '1v1': '1 gegen 1'};

/**
 * Analysing a game: who plays where, the score, observing the current video or live session,
 * and saving it – the game goes into the database together with the strengths and weaknesses
 * found for each player.
 */
@Component({
             selector: 'app-game-panel',
             imports: [RouterLink, Icon, ScoutingReportView, SetScores, ShotStatistics],
             template: `
               @let game = analysis();
               <section class="card stack">
                 @if (lineupOpen()) {
                   <label class="field">
                     Spiel
                     <input
                       type="text"
                       maxlength="200"
                       placeholder="z. B. Liga Runde 3"
                       [value]="game.title()"
                       (input)="game.title.set(value($event))"
                     />
                   </label>

                   <div class="segmented">
                     @for (format of formats; track format) {
                       <button
                         type="button"
                         [class.active]="game.format() === format"
                         [attr.aria-pressed]="game.format() === format"
                         (click)="game.format.set(format)"
                       >
                         {{ formatLabels[format] }}
                       </button>
                     }
                   </div>

                   <div class="lineup">
                     @for (team of teams; track team) {
                       <div class="lineup-team stack">
                         <strong>{{ teamLabels[team] }}</strong>
                         @for (slot of slotsOf(team); track slot.key) {
                           <label class="field small">
                             {{ slot.label }}
                             <select
                               [attr.aria-label]="teamLabels[team] + ' ' + slot.label"
                               (change)="pick(slot.key, $event)"
                             >
                               <option value="" [selected]="!game.lineup()[slot.key]">– offen –</option>
                               @for (player of store.players(); track player.id) {
                                 <option
                                   [value]="player.id"
                                   [selected]="player.id === game.lineup()[slot.key]"
                                 >
                                   {{ player.name }}
                                 </option>
                               }
                             </select>
                           </label>
                         }
                       </div>
                     }
                   </div>
                   <div class="row spread">
                     <button type="button" class="link small" (click)="adding.set(!adding())">
                       Neuen Spieler anlegen
                     </button>
                     @if (game.active() || game.hasData()) {
                       <button type="button" class="link small" (click)="lineupOpen.set(false)">Fertig</button>
                     }
                   </div>
                   @if (adding()) {
                     <div class="stack">
                       <input
                         type="text"
                         maxlength="60"
                         aria-label="Name des Spielers"
                         placeholder="Name oder Kürzel"
                         [value]="newName()"
                         (input)="newName.set(value($event))"
                         (keydown.enter)="addPlayer()"
                       />
                       <div class="segmented">
                         @for (position of positions; track position) {
                           <button
                             type="button"
                             [class.active]="newPosition() === position"
                             [attr.aria-pressed]="newPosition() === position"
                             (click)="newPosition.set(position)"
                           >
                             {{ positionLabels[position] }}
                           </button>
                         }
                       </div>
                       <p class="muted small">
                         Nur mit Einverständnis der Person, ein Kürzel genügt. Auskunft und Löschen: Seite des
                         Spielers › „Datenschutz“.
                       </p>
                       <button
                         type="button"
                         class="primary"
                         [disabled]="!newName().trim()"
                         (click)="addPlayer()"
                       >
                         Anlegen
                       </button>
                     </div>
                   }
                 } @else {
                   <div class="row spread lineup-summary">
          <span class="small">
            @if (game.title()) {
              <strong>{{ game.title() }}</strong> ·
            }
            {{ lineupSummary() }}
          </span>
                     <button type="button" class="link small" (click)="lineupOpen.set(true)">
                       Aufstellung ändern
                     </button>
                   </div>
                 }

                 <div class="scoreboard" aria-label="Spielstand">
                   @for (team of teams; track team; let last = $last) {
                     <div class="score-team">
                       <span class="small muted">{{ teamLabels[team] }}</span>
                       <div class="row">
                         <button
                           type="button"
                           class="icon-btn"
                           [attr.aria-label]="'Tor ' + teamLabels[team] + ' abziehen'"
                           (click)="game.changeScore(team, -1)"
                         >
                           −
                         </button>
                         <span class="score-value">{{ game.score()[team] }}</span>
                         <button
                           type="button"
                           class="icon-btn"
                           [attr.aria-label]="'Tor ' + teamLabels[team]"
                           (click)="game.changeScore(team, 1)"
                         >
                           +
                         </button>
                       </div>
                     </div>
                     @if (!last) {
                       <span class="score-colon">:</span>
                     }
                   }
                 </div>
                 @if (game.result().sets.length) {
                   <app-set-scores [sets]="game.result().sets" (changed)="game.changeSets($event)"/>
                 }
                 @if (game.result().conflict; as conflict) {
                   <p class="hint small" role="status">
                     Das Zählwerk zeigt {{ conflict.shown }} {{ conflict.shown === 1 ? 'Tor' : 'Tore' }} für
                     {{ teamLabels[conflict.team] }}.
                     <button type="button" class="link" (click)="game.settle(true)">Übernehmen</button>
                     <button type="button" class="link" (click)="game.settle(false)">Spielstand behalten</button>
                   </p>
                 }
                 @if (game.score().home + game.score().away) {
                   <button type="button" class="link small" (click)="game.endSet()">Satz beenden</button>
                 }
                 <p class="muted small">
                   Erkannte Tore zählen automatisch. Beobachtet: {{ observed() }} ·
                   {{ game.shots.shots().length }} Schüsse ·
                   {{ game.reports().home.passes + game.reports().away.passes }} Pässe 5 → 3
                   @if (game.paused()) {
                     <br/>Video lief von vorn – Beobachtung pausiert, damit nichts doppelt zählt.
                   }
                 </p>
                 <div class="row">
                   @if (game.active()) {
                     <button type="button" (click)="game.stop()">Pause</button>
                   } @else {
                     <button type="button" class="primary" (click)="game.start()">Beobachten</button>
                   }
                   <button type="button" [disabled]="!game.hasData() || saving()" (click)="save()">
                     <app-icon name="save" [size]="18"/>
                     Spiel speichern
                   </button>
                   <button type="button" class="ghost" (click)="game.reset()">Neues Spiel</button>
                 </div>
                 @if (saved(); as result) {
                   <p class="small call-status">
                     Gespeichert, {{ result.notes }} Stärke(n)/Schwäche(n) erkannt.
                     <a class="link" [routerLink]="['/games', result.id]">Zum Spiel</a>
                   </p>
                 }

                 @if (game.format() === '2v2' && (game.active() || game.hasData())) {
                   <div class="row">
                     <span class="small">Positionswechsel:</span>
                     @for (team of teams; track team) {
                       <button
                         type="button"
                         class="chip"
                         [title]="'Stürmer und Abwehr von ' + teamLabels[team] + ' tauschen die Plätze'"
                         (click)="game.swap(team)"
                       >
                         {{ teamLabels[team] }} tauscht
                       </button>
                     }
                     @if (game.swaps() > 0) {
                       <span class="muted small">{{ game.swaps() }}× getauscht</span>
                     }
                   </div>
                 }

                 @if (game.active() || game.hasData()) {
                   <div class="stack marker-box">
                     <strong class="small">
                       Markieren für {{ markTarget()?.name ?? 'niemanden (Position offen)' }}
                     </strong>
                     <div class="chips wrap">
                       <button
                         type="button"
                         class="chip"
                         [class.active]="markFor() === null"
                         [attr.aria-pressed]="markFor() === null"
                         title="Der Spieler an der Stange mit dem Ball"
                         (click)="markFor.set(null)"
                       >
                         am Ball
                       </button>
                       @for (player of lineupPlayers(); track player.id) {
                         <button
                           type="button"
                           class="chip"
                           [class.active]="markFor() === player.id"
                           [attr.aria-pressed]="markFor() === player.id"
                           (click)="markFor.set(player.id)"
                         >
                           {{ player.name }}
                         </button>
                       }
                     </div>
                     <div class="chips wrap">
                       @for (label of markerLabels; track label) {
                         <button type="button" (click)="mark(label)">{{ label }}</button>
                       }
                     </div>
                     <input
                       type="text"
                       maxlength="60"
                       placeholder="Eigene Markierung, Enter"
                       aria-label="Eigene Markierung"
                       (keydown.enter)="markCustom($event)"
                     />
                     @if (game.markers()[0]; as last) {
                       <p class="small muted">
                         Zuletzt: {{ last.label }} – {{ nameOf(last.playerId) }} bei {{ clock(last.time) }} ·
                         {{ game.markers().length }} Markierung(en)
                       </p>
                     }
                   </div>
                 }

                 <div class="segmented sub-nav">
                   @for (option of views; track option.view) {
                     <button
                       type="button"
                       [class.active]="view() === option.view"
                       [attr.aria-pressed]="view() === option.view"
                       (click)="view.set(option.view)"
                     >
                       {{ option.label }}
                     </button>
                   }
                 </div>
                 @if (view() === 'shots') {
                   <app-shot-statistics [recorded]="game.shots.shots()"/>
                 } @else {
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
                   <app-scouting-report
                     [report]="game.reports()[view() === 'home' ? 'home' : 'away']"
                     [view]="aspect()"
                   />
                 }
               </section>
             `,
           })
export class GamePanel {
  readonly analysis = input.required<GameAnalysis>();
  readonly profile = input.required<TableProfile>();

  protected readonly store = inject(ScoutingStore);
  protected readonly view = signal<PanelView>('home');
  protected readonly aspect = signal<ScoutingView>('shots');
  protected readonly adding = signal(false);
  protected readonly newName = signal('');
  protected readonly newPosition = signal<PlayerPosition>('attack');
  protected readonly saving = signal(false);
  protected readonly saved = signal<{ id: string; notes: number } | null>(null);
  /** Lineup and title are edited before observing; afterwards they shrink to one line. */
  protected readonly lineupOpen = linkedSignal(
    () => !this.analysis().active() && !this.analysis().hasData(),
  );
  protected readonly teams: Team[] = ['home', 'away'];
  protected readonly formats: GameFormat[] = ['2v2', '1v1'];
  protected readonly positions: PlayerPosition[] = ['attack', 'defense'];
  protected readonly teamLabels = TEAM_LABELS;
  protected readonly formatLabels = FORMAT_LABELS;
  protected readonly positionLabels = POSITION_LABELS;
  protected readonly views: { view: PanelView; label: string }[] = [
    {view: 'home', label: 'Heim'},
    {view: 'away', label: 'Gast'},
    {view: 'shots', label: 'Alle Schüsse'},
  ];
  protected readonly aspects: { view: ScoutingView; label: string }[] = [
    {view: 'shots', label: 'Schüsse 3er'},
    {view: 'passes', label: 'Pässe 5 → 3'},
    {view: 'goalie', label: 'Torwart & Lücken'},
  ];

  /** Who the next marker is for; null = the player at the ball. */
  protected readonly markFor = signal<string | null>(null);
  protected readonly markerLabels = [
    'Fehler',
    'Ballverlust',
    'Starker Block',
    'Torchance',
    'Guter Pass',
    'Glück',
  ];
  protected readonly lineupPlayers = computed(() => {
    const ids = this.ids();
    return [...new Set(Object.values(ids).filter((id): id is string => id !== null))].map((id) => ({
      id,
      name: this.nameOf(id),
    }));
  });
  protected readonly markTarget = computed(() => {
    const ids = this.ids();
    const chosen = this.markFor();
    if (chosen) {
      const home = ids.homeAttackId === chosen || ids.homeDefenseId === chosen;
      return {
        playerId: chosen,
        team: (home ? 'home' : 'away') as Team,
        name: this.nameOf(chosen),
      };
    }
    const atBall = this.analysis().atBall();
    if (!atBall) {
      return null;
    }
    const front = atBall.role === 'attack' || atBall.role === 'midfield';
    const slot: Slot =
      atBall.team === 'home'
      ? front
        ? 'homeAttackId'
        : 'homeDefenseId'
      : front
        ? 'awayAttackId'
        : 'awayDefenseId';
    const playerId = ids[slot];
    return playerId ? {playerId, team: atBall.team, name: this.nameOf(playerId)} : null;
  });

  protected readonly lineupSummary = computed(() => {
    const ids = this.ids();
    const team = (attack: string | null, defense: string | null) =>
      this.analysis().format() === '1v1'
      ? this.nameOf(attack)
      : `${this.nameOf(attack)} / ${this.nameOf(defense)}`;
    return (
      `${FORMAT_LABELS[this.analysis().format()]} · ` +
      `${TEAM_LABELS.home}: ${team(ids.homeAttackId, ids.homeDefenseId)} – ` +
      `${TEAM_LABELS.away}: ${team(ids.awayAttackId, ids.awayDefenseId)}`
    );
  });

  protected readonly observed = computed(() => {
    const {home, away} = this.analysis().reports();
    return `${formatNumber(Math.max(home.seconds, away.seconds) / 60, 1)} min Abwehr`;
  });

  /** The lineup as it will be saved: in 1 gegen 1 a team's player plays attack and defence. */
  private ids(): GameLineup {
    const lineup = this.analysis().lineup();
    return this.analysis().format() === '1v1'
           ? {...lineup, homeDefenseId: lineup.homeAttackId, awayDefenseId: lineup.awayAttackId}
           : lineup;
  }

  protected nameOf(id: string | null): string {
    return (id && this.store.player(id)?.name) || 'offen';
  }

  /** Stream time as "12:34". */
  protected clock(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  protected mark(label: string): void {
    const target = this.markTarget();
    this.analysis().mark(label, target?.playerId ?? null, target?.team ?? null);
  }

  protected markCustom(event: Event): void {
    const input = event.target as HTMLInputElement;
    const label = input.value.trim();
    if (!label) {
      return;
    }
    this.mark(label);
    input.value = '';
  }

  protected slotsOf(team: Team): { key: Slot; label: string }[] {
    if (this.analysis().format() === '1v1') {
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

  protected pick(slot: Slot, event: Event): void {
    const id = (event.target as HTMLSelectElement).value || null;
    this.analysis().lineup.update((lineup) => ({...lineup, [slot]: id}));
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async addPlayer(): Promise<void> {
    const name = this.newName().trim();
    if (!name) {
      return;
    }
    await this.store.addPlayer(name, this.newPosition());
    this.newName.set('');
    this.adding.set(false);
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    try {
      const {game, notes} = await saveAnalysedGame(this.analysis(), this.store, this.profile());
      this.saved.set({id: game.id, notes});
    }
    finally {
      this.saving.set(false);
    }
  }
}
