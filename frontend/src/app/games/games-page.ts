import {Component, computed, inject} from '@angular/core';
import {RouterLink} from '@angular/router';
import {formatDate} from '../core/format';
import type {GameLineup} from '../core/models';
import {ScoutingStore} from '../core/scouting-store';

/** All analysed games, newest first. */
@Component({
             selector: 'app-games-page',
             imports: [RouterLink],
             template: `
               <main class="page stack">
                 <h1>Spiele</h1>
                 @if (rows().length === 0) {
                   <p class="muted">
                     Noch keine Spiele. Im Live-Tab „Spiel aufnehmen“ die Spieler zuordnen, ein Video laden
                     oder live beobachten und „Spiel speichern“ tippen.
                   </p>
                 }
                 <ul class="player-list">
                   @for (row of rows(); track row.id) {
                     <li>
                       <a class="card player-card" [routerLink]="['/games', row.id]">
              <span class="row spread">
                <strong>{{ row.title }}</strong>
                <span class="score-chip">{{ row.score }}</span>
              </span>
                         <span class="small">{{ row.home }} – {{ row.away }}</span>
                         <span class="muted small">
                {{ row.date }} · {{ row.format }} · {{ row.shots }} Schüsse ·
                           {{ row.notes }} Stärken/Schwächen erkannt
              </span>
                       </a>
                     </li>
                   }
                 </ul>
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
      home: this.names(game, 'home'),
      away: this.names(game, 'away'),
      date: formatDate(game.playedAt.slice(0, 10)),
      format: game.format === '1v1' ? '1 gegen 1' : '2 gegen 2',
      shots: (game.data.teams.home.shots?.length ?? 0) + (game.data.teams.away.shots?.length ?? 0),
      notes: notes.filter((n) => n.gameId === game.id).length,
    }));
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
