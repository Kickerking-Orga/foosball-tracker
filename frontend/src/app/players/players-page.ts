import {Component, computed, inject, signal} from '@angular/core';
import {RouterLink} from '@angular/router';
import {formatDate, formatNumber} from '../core/format';
import type {PlayerPosition, StoredRecording} from '../core/models';
import {ScoutingStore} from '../core/scouting-store';
import {Icon} from '../shared/icon';
import {TABLE} from '../vision/active-table';
import {scoutingReport} from '../vision/scouting';
import {ratings, START_RATING} from './player-stats';
import {observedTime, playerHeadline, POSITION_LABELS} from './player-summary';

/** All players with their most telling statistic, and recordings not assigned yet. */
@Component({
             selector: 'app-players-page',
             imports: [RouterLink, Icon],
             template: `
               <main class="page stack">
                 <div class="row spread">
                   <h1>Spieler</h1>
                   <span class="row">
          <a class="button" routerLink="/players/compare">Vergleichen</a>
          <button type="button" class="primary" (click)="adding.set(!adding())">
            <app-icon name="plus" [size]="18"/>Spieler
          </button>
        </span>
                 </div>

                 @if (adding()) {
                   <section class="card stack">
                     <label class="field">
                       Name oder Kürzel
                       <input
                         type="text"
                         maxlength="60"
                         [value]="name()"
                         (input)="name.set(value($event))"
                         (keydown.enter)="add()"
                       />
                     </label>
                     <div class="field">
                       Position
                       <div class="segmented">
                         @for (p of positions; track p) {
                           <button type="button" [class.active]="position() === p" (click)="position.set(p)">
                             {{ positionLabels[p] }}
                           </button>
                         }
                       </div>
                     </div>
                     <p class="muted small">
                       Spieler nur mit ihrem Einverständnis anlegen, ein Kürzel genügt. Auskunft und
                       vollständiges Löschen gibt es auf der Seite des Spielers unter „Datenschutz“.
                     </p>
                     <button type="button" class="primary" [disabled]="!name().trim()" (click)="add()">
                       Anlegen
                     </button>
                   </section>
                 }

                 @if (cards().length === 0) {
                   <p class="muted">
                     Noch keine Spieler. Lege einen an und ordne ihn im Live-Tab „Spiel aufnehmen“ einer
                     Position zu – Statistik, Stärken und Schwächen entstehen aus allen seinen Spielen.
                   </p>
                 }
                 <ul class="player-list">
                   @for (card of cards(); track card.id) {
                     <li>
                       <a class="card player-card" [routerLink]="['/players', card.id]">
              <span class="row spread">
                <strong>{{ card.name }}</strong>
                <span class="row">
                  <span class="muted small" title="Wertung aus allen Spielergebnissen">{{
                      formatNumber(card.rating, 0)
                    }}</span>
                  <span class="chip active">{{ positionLabels[card.position] }}</span>
                </span>
              </span>
                         <span class="small">{{ card.headline }}</span>
                         <span class="muted small">
                {{ card.games }} {{ card.games === 1 ? 'Spiel' : 'Spiele' }} ·
                           {{ observed(card.seconds) }} Abwehr · {{ card.shots }} Schüsse ·
                           {{ card.passes }} Pässe
              </span>
                         @if (card.strengths + card.weaknesses > 0) {
                           <span class="small">
                  <span class="note-strength">{{ card.strengths }} Stärken</span> ·
                  <span class="note-weakness">{{ card.weaknesses }} Schwächen</span>
                </span>
                         }
                       </a>
                     </li>
                   }
                 </ul>

                 @if (unassigned().length > 0) {
                   <section class="card stack">
                     <h2>Nicht zugeordnete Aufnahmen</h2>
                     <ul class="saved-list">
                       @for (recording of unassigned(); track recording.id) {
                         <li>
                <span>
                  <strong>{{ recording.title }}</strong>
                  <span class="muted small">{{ date(recording.savedAt) }}</span>
                </span>
                           <select aria-label="Spieler zuordnen" (change)="assign(recording, $event)">
                             <option value="" selected>– zuordnen –</option>
                             @for (player of store.players(); track player.id) {
                               <option [value]="player.id">{{ player.name }}</option>
                             }
                           </select>
                         </li>
                       }
                     </ul>
                   </section>
                 }
               </main>
             `,
           })
export class PlayersPage {
  protected readonly store = inject(ScoutingStore);
  protected readonly adding = signal(false);
  protected readonly name = signal('');
  protected readonly position = signal<PlayerPosition>('attack');
  protected readonly positions: PlayerPosition[] = ['attack', 'defense'];
  protected readonly positionLabels = POSITION_LABELS;
  protected readonly formatNumber = formatNumber;
  protected readonly observed = observedTime;
  protected readonly date = (iso: string) => formatDate(iso.slice(0, 10));

  protected readonly cards = computed(() => {
    this.store.recordings();
    this.store.notes();
    const all = ratings(this.store.games());
    return this.store.players().map((player) => {
      const data = this.store.profile(player.id);
      const report = data ? scoutingReport(data, TABLE) : null;
      // A finding from several games counts once.
      const notes = new Map(
        this.store.notesOf(player.id).map((n) => [`${n.insightKey ?? n.id}|${n.kind}`, n.kind]),
      );
      const kinds = [...notes.values()];
      return {
        id: player.id,
        name: player.name,
        position: player.position,
        headline: playerHeadline(report, player.position),
        games: this.store.gamesOf(player.id).length,
        rating: all.get(player.id)?.rating ?? START_RATING,
        strengths: kinds.filter((k) => k === 'strength').length,
        weaknesses: kinds.filter((k) => k === 'weakness').length,
        seconds: report?.seconds ?? 0,
        shots: report?.shots ?? 0,
        passes: report?.passes ?? 0,
      };
    });
  });

  protected readonly unassigned = computed(() => {
    this.store.recordings();
    return this.store.recordingsOf(null);
  });

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async add(): Promise<void> {
    const name = this.name().trim();
    if (!name) {
      return;
    }
    await this.store.addPlayer(name, this.position());
    this.name.set('');
    this.adding.set(false);
  }

  protected assign(recording: StoredRecording, event: Event): void {
    const playerId = (event.target as HTMLSelectElement).value;
    if (playerId) {
      void this.store.assign(recording.id, playerId);
    }
  }
}
