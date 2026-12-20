import {
  afterNextRender,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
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
    <main class="page collection">
      <header class="page-header">
        <h1>
          Spieler <span class="entry-count">[{{ cards().length }}]</span>
        </h1>
        <div class="row">
          <a class="button" routerLink="/players/compare">Vergleichen</a>
          <button
            #createButton
            type="button"
            [class.primary]="!adding()"
            [attr.aria-expanded]="adding()"
            [disabled]="saving()"
            (click)="toggleForm()"
          >
            <app-icon [name]="adding() ? 'close' : 'plus'" [size]="18" />
            {{ adding() ? 'Abbrechen' : 'Spieler anlegen' }}
          </button>
        </div>
      </header>

      @if (adding()) {
        <form
          class="card stack"
          (submit)="$event.preventDefault(); add()"
          (keydown.escape)="toggleForm()"
        >
          <label class="field">
            Name oder Kürzel
            <input
              #playerName
              type="text"
              maxlength="60"
              required
              [disabled]="saving()"
              [value]="name()"
              (input)="name.set(playerName.value)"
            />
          </label>
          <div class="field" role="group" aria-label="Position">
            Position
            <div class="segmented">
              @for (p of positions; track p) {
                <button
                  type="button"
                  [class.active]="position() === p"
                  [attr.aria-pressed]="position() === p"
                  [disabled]="saving()"
                  (click)="position.set(p)"
                >
                  {{ positionLabels[p] }}
                </button>
              }
            </div>
          </div>
          <span class="muted small">
            Lege Spieler nur mit ihrem Einverständnis an. Ein Kürzel genügt. Im Spielerprofil unter
            „Datenschutz“ kannst du die Daten exportieren und löschen.
          </span>
          @if (saveError()) {
            <p class="error" role="alert">
              Speichern fehlgeschlagen. Prüfe, ob dein Browser lokale Daten zulässt, und versuche es
              erneut.
            </p>
          }
          <button type="submit" class="primary" [disabled]="!name().trim() || saving()">
            {{ saving() ? 'Speichert …' : 'Anlegen' }}
          </button>
        </form>
      }

      @if (cards().length === 0 && !adding()) {
        <section class="card collection-empty">
          <app-icon name="users" [size]="40" />
          <h2>Noch keine Spieler angelegt</h2>
          <p>
            Lege einen Spieler an und ordne ihm unter „Spiel aufnehmen“ eine Position zu. Nach dem
            Speichern siehst du hier seine Statistik, Stärken und Schwächen.
          </p>
        </section>
      }
      @if (cards().length > 1 || filter()) {
        <div class="collection-filter">
          <label class="field">
            Spieler filtern
            <input
              #search
              type="search"
              placeholder="Name oder Position"
              [value]="filter()"
              (input)="filter.set(search.value)"
            />
          </label>
          @if (filter()) {
            <button type="button" (click)="filter.set(''); search.focus()">Filter löschen</button>
          }
        </div>
      }
      @if (filter()) {
        <p class="muted small" role="status">
          {{
            matches().length
              ? matches().length + ' Treffer'
              : 'Kein Spieler gefunden. Prüfe den Suchbegriff oder lösche den Filter.'
          }}
        </p>
      }
      <ul class="player-list">
        @for (card of matches(); track card.id) {
          <li>
            <a class="card player-card" [routerLink]="['/players', card.id]">
              <span class="row spread">
                <strong>{{ card.name }}</strong>
                <span class="row">
                  <span class="muted small">Wertung {{ formatNumber(card.rating, 0) }}</span>
                  <span class="chip active">{{ positionLabels[card.position] }}</span>
                </span>
              </span>
              <span class="small">{{ card.headline }}</span>
              <span class="muted small">
                {{ card.games }} {{ card.games === 1 ? 'Spiel' : 'Spiele' }} ·
                {{ observed(card.seconds) }} Abwehr · {{ card.shots }}
                {{ card.shots === 1 ? 'Schuss' : 'Schüsse' }} · {{ card.passes }}
                {{ card.passes === 1 ? 'Pass' : 'Pässe' }}
              </span>
              @if (card.strengths + card.weaknesses > 0) {
                <span class="small">
                  <span class="note-strength"
                    >{{ card.strengths }} {{ card.strengths === 1 ? 'Stärke' : 'Stärken' }}</span
                  >
                  ·
                  <span class="note-weakness"
                    >{{ card.weaknesses }}
                    {{ card.weaknesses === 1 ? 'Schwäche' : 'Schwächen' }}</span
                  >
                </span>
              }
            </a>
          </li>
        }
      </ul>

      @if (unassigned().length > 0) {
        <section class="card stack details-body">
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
  private readonly injector = inject(Injector);
  private readonly playerName = viewChild<ElementRef<HTMLInputElement>>('playerName');
  private readonly createButton = viewChild.required<ElementRef<HTMLButtonElement>>('createButton');
  protected readonly adding = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal(false);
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

  protected readonly filter = signal('');
  protected readonly matches = computed(() => {
    const query = this.filter().trim().toLowerCase();
    if (!query) return this.cards();
    return this.cards().filter((card) =>
      [card.name, this.positionLabels[card.position]].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  });

  protected readonly unassigned = computed(() => {
    this.store.recordings();
    return this.store.recordingsOf(null);
  });

  protected toggleForm(): void {
    if (this.saving()) return;
    this.saveError.set(false);
    this.adding.update((open) => !open);
    this.focusForm();
  }

  private focusForm(): void {
    afterNextRender(() => (this.playerName() ?? this.createButton()).nativeElement.focus(), {
      injector: this.injector,
    });
  }

  protected async add(): Promise<void> {
    const name = this.name().trim();
    if (!name || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(false);
    try {
      await this.store.addPlayer(name, this.position());
      this.filter.set('');
      this.name.set('');
    } catch {
      this.saveError.set(true);
      this.focusForm();
      return;
    } finally {
      this.saving.set(false);
    }
    this.toggleForm();
  }

  protected assign(recording: StoredRecording, event: Event): void {
    const playerId = (event.target as HTMLSelectElement).value;
    if (playerId) {
      void this.store.assign(recording.id, playerId);
    }
  }
}
