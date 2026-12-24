import {Component, computed, inject, signal} from '@angular/core';
import {RouterLink} from '@angular/router';
import {formatDate} from '../core/format';
import type {GameLineup} from '../core/models';
import {ScoutingStore} from '../core/scouting-store';
import {setList} from '../live/score-keeper';
import {Icon} from '../shared/icon';

/** All analysed games, newest first. */
@Component({
  selector: 'app-games-page',
  imports: [RouterLink, Icon],
  template: `
    <main class="page collection">
      <header class="page-header">
        <h1>
          Spiele <span class="entry-count">[{{ rows().length }}]</span>
        </h1>
        <a class="button primary" routerLink="/">
          <app-icon name="live" [size]="18" />Zur Live-Analyse
        </a>
      </header>

      @if (rows().length === 0) {
        <section class="card collection-empty">
          <app-icon name="games" [size]="40" />
          <h2>Noch keine Spiele gespeichert</h2>
          <p>
            Öffne in der Live-Analyse ein Video und wähle „Video als Spiel speichern“. Du kannst
            auch direkt mit der Kamera aufnehmen.
          </p>
        </section>
      } @else {
        @if (rows().length > 1 || filter()) {
          <div class="collection-filter">
            <label class="field">
              Spiele filtern
              <input
                #search
                type="search"
                placeholder="Titel, Datum oder Spieler"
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
                : 'Kein Spiel gefunden. Prüfe den Suchbegriff oder lösche den Filter.'
            }}
          </p>
        }
        <ul class="player-list">
          @for (row of matches(); track row.id) {
            <li>
              <a class="card player-card" [routerLink]="['/games', row.id]">
                <span class="row spread">
                  <strong>{{ row.title }}</strong>
                  <span class="score-chip">
                    {{ row.score }}
                    @if (row.sets) {
                      <span class="muted small">Sätze ({{ row.sets }})</span>
                    }
                  </span>
                </span>
                <span class="small">{{ row.home }} – {{ row.away }}</span>
                <span class="muted small">
                  {{ row.date }} · {{ row.format }} · {{ row.shots }}
                  {{ row.shots === 1 ? 'Schuss' : 'Schüsse' }} · {{ row.notes }} Stärken/Schwächen
                  erkannt
                </span>
              </a>
            </li>
          }
        </ul>
      }
    </main>
  `,
})
export class GamesPage {
  private readonly store = inject(ScoutingStore);

  protected readonly rows = computed(() => {
    const notes = this.store.notes();
    return this.store.games().map((game) => ({
      id: game.id,
      title: game.title,
      score: `${game.scoreHome}:${game.scoreAway}`,
      sets: setList(game.data.sets),
      home: this.names(game, 'home'),
      away: this.names(game, 'away'),
      date: formatDate(game.playedAt.slice(0, 10)),
      format: game.format === '1v1' ? '1 gegen 1' : '2 gegen 2',
      shots: (game.data.teams.home.shots?.length ?? 0) + (game.data.teams.away.shots?.length ?? 0),
      notes: notes.filter((n) => n.gameId === game.id).length,
    }));
  });

  protected readonly filter = signal('');
  protected readonly matches = computed(() => {
    const query = this.filter().trim().toLowerCase();
    if (!query) return this.rows();
    return this.rows().filter((row) =>
      [row.title, row.date, row.home, row.away].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  });

  /** The team's players, "?" for open positions. */
  private names(game: GameLineup, team: 'home' | 'away'): string {
    const ids =
      team === 'home'
        ? [game.homeAttackId, game.homeDefenseId]
        : [game.awayAttackId, game.awayDefenseId];
    const names = [...new Set(ids)].map((id) => (id && this.store.player(id)?.name) || '?');
    return names.join(' / ');
  }
}
