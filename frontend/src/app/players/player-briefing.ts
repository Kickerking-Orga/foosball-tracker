import {Component, computed, inject, input, signal} from '@angular/core';
import {RouterLink} from '@angular/router';
import {formatDate, formatNumber} from '../core/format';
import type {NoteKind} from '../core/models';
import {gameParts, roleIn} from '../core/player-data';
import {ScoutingStore} from '../core/scouting-store';
import {Icon} from '../shared/icon';
import {TABLE} from '../vision/active-table';
import {PASS_LINE_LABELS, scoutingReport, slicePositions, ZONE_LABELS} from '../vision/scouting';
import {findInsights} from './insights';
import {savesMap} from './player-stats';
import {SavesMap} from './saves-map';

const LINE_LABELS = {straight: 'gerade', angled: 'schräg', bank: 'Bande'} as const;
/** Findings shown per side. */
const TOP = 5;

interface Point {
  text: string;
  detail: string;
}

/**
 * What to know before playing against a player: his weaknesses to use, his strengths to watch,
 * where shots go in against him, his habits, and the head-to-head record with another player.
 */
@Component({
             selector: 'app-player-briefing',
             imports: [RouterLink, Icon, SavesMap],
             template: `
               <main class="page stack">
                 <header class="page-header">
                   <h1>Gegner-Briefing @if (player(); as p) { · {{ p.name }} }</h1>
                   <a [routerLink]="player() ? ['/players', id()] : ['/players']" class="link back-link">
                     <app-icon name="back" [size]="18"/>{{ player() ? 'Spielerprofil' : 'Spieler' }}
                   </a>
                 </header>
                 @if (player(); as p) {
                   <section class="card stack">
                     <h2 class="note-heading note-weakness">Seine Schwächen – nutzen</h2>
                     <ul class="note-list">
                       @for (point of points().weakness; track point.text) {
                         <li class="note-weakness">
                           <span>{{ point.text }}</span>
                           <span class="muted small">{{ point.detail }}</span>
                         </li>
                       } @empty {
                         <li class="muted small">Noch keine erkannt.</li>
                       }
                     </ul>
                   </section>

                   <section class="card stack">
                     <h2 class="note-heading note-strength">Seine Stärken – aufpassen</h2>
                     <ul class="note-list">
                       @for (point of points().strength; track point.text) {
                         <li class="note-strength">
                           <span>{{ point.text }}</span>
                           <span class="muted small">{{ point.detail }}</span>
                         </li>
                       } @empty {
                         <li class="muted small">Noch keine erkannt.</li>
                       }
                     </ul>
                   </section>

                   @if (againstShots().length > 0) {
                     <section class="card stack">
                       <h2>Was gegen ihn trifft</h2>
                       <ul class="insight-list">
                         @for (line of bestChances(); track line) {
                           <li>{{ line }}</li>
                         }
                       </ul>
                       <app-saves-map [shots]="againstShots()"/>
                     </section>
                   }

                   @if (habits().length > 0) {
                     <section class="card stack">
                       <h2>Seine Gewohnheiten</h2>
                       <ul class="insight-list">
                         @for (line of habits(); track line) {
                           <li>{{ line }}</li>
                         }
                       </ul>
                     </section>
                   }

                   <section class="card stack">
                     <h2>Direkter Vergleich</h2>
                     <select aria-label="Spieler für den direkten Vergleich" (change)="pick($event)">
                       <option value="" [selected]="!other()">– Spieler wählen –</option>
                       @for (candidate of others(); track candidate.id) {
                         <option [value]="candidate.id" [selected]="candidate.id === other()">
                           {{ candidate.name }}
                         </option>
                       }
                     </select>
                     @if (headToHead(); as h) {
                       <p>
                         <strong>{{ h.name }}</strong> gegen {{ p.name }}: {{ h.wins }} Siege,
                         {{ h.draws }} Unentschieden, {{ h.losses }} Niederlagen
                       </p>
                       @if (h.lines.length > 0) {
                         <ul class="insight-list">
                           @for (line of h.lines; track line) {
                             <li>{{ line }}</li>
                           }
                         </ul>
                       }
                       <ul class="saved-list">
                         @for (game of h.games; track game.id) {
                           <li>
                             <a class="link" [routerLink]="['/games', game.id]">{{ game.title }}</a>
                             <span class="muted small">{{ game.date }} · {{ game.score }}</span>
                           </li>
                         } @empty {
                           <li class="muted small">Noch kein Spiel gegeneinander.</li>
                         }
                       </ul>
                     }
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
export class PlayerBriefing {
  readonly id = input.required<string>();

  private readonly store = inject(ScoutingStore);
  protected readonly other = signal<string | null>(null);

  protected readonly player = computed(() => this.store.players().find((p) => p.id === this.id()));
  protected readonly others = computed(() =>
                                         this.store.players().filter((p) => p.id !== this.id()),
  );
  private readonly data = computed(() => {
    this.store.games();
    this.store.recordings();
    return this.store.profile(this.id());
  });
  protected readonly againstShots = computed(() => {
    this.store.games();
    return this.store.opponentProfile(this.id())?.shots ?? [];
  });

  /** Findings from all data first (with how sure they are), then the ones seen in several games. */
  protected readonly points = computed<Record<NoteKind, Point[]>>(() => {
    const data = this.data();
    const overall = data
                    ? findInsights(
        data,
        {attack: true, defense: true},
        this.store.opponentProfile(this.id()),
        TABLE,
      )
                    : [];
    const result: Record<NoteKind, Point[]> = {strength: [], weakness: []};
    for (const insight of overall) {
      result[insight.kind].push({
                                  text: insight.text,
                                  detail: `${insight.certainty}, aus ${insight.n} Szenen`,
                                });
    }
    const seen = new Set(overall.map((i) => `${i.key}|${i.kind}`));
    const counts = new Map<string, { text: string; kind: NoteKind; games: Set<string | null> }>();
    for (const note of this.store.notesOf(this.id())) {
      const key = `${note.insightKey ?? note.text}|${note.kind}`;
      if (seen.has(key)) {
        continue;
      }
      const entry = counts.get(key) ?? {text: note.text, kind: note.kind, games: new Set()};
      entry.games.add(note.gameId);
      counts.set(key, entry);
    }
    for (const entry of [...counts.values()].sort((a, b) => b.games.size - a.games.size)) {
      const detail = entry.games.has(null)
                     ? 'eigene Notiz'
                     : `in ${entry.games.size} ${entry.games.size === 1 ? 'Spiel' : 'Spielen'} gesehen`;
      result[entry.kind].push({text: entry.text, detail});
    }
    return {strength: result.strength.slice(0, TOP), weakness: result.weakness.slice(0, TOP)};
  });

  /** The thirds and lines where shots went in most often against him. */
  protected readonly bestChances = computed(() =>
                                              savesMap(this.againstShots())
                                                .filter((cell) => cell.zone !== null && cell.shots >= 2 && cell.goals > 0)
                                                .sort((a, b) => b.goals / b.shots - a.goals / a.shots || b.shots - a.shots)
                                                .slice(0, 3)
                                                .map(
                                                  (cell) =>
                                                    `${LINE_LABELS[cell.line]} ${ZONE_LABELS[cell.zone!]}: ${cell.goals} von ${cell.shots} drin`,
                                                ),
  );

  protected readonly habits = computed(() => {
    const data = this.data();
    if (!data) {
      return [];
    }
    const r = scoutingReport(data, TABLE);
    const lines: string[] = [];
    const zone = [...r.shotZones].filter((z) => z.zone).sort((a, b) => b.count - a.count)[0];
    if (r.shots > 0 && zone) {
      lines.push(
        `Schießt meist ${ZONE_LABELS[zone.zone!]} (${percent(zone.share)} von ${r.shots} Schüssen, Sicht der Abwehr).`,
      );
    }
    if (r.shotTypes[0]) {
      lines.push(`Lieblingsschuss: ${r.shotTypes[0].label} (${percent(r.shotTypes[0].share)}).`);
    }
    if (r.avgHoldShot !== null) {
      lines.push(`Wartet an der 3er im Schnitt ${formatNumber(r.avgHoldShot)} s bis zum Schuss.`);
    }
    const pass = r.passOptions[0];
    if (pass) {
      lines.push(
        `Passt meist ${PASS_LINE_LABELS[pass.line]} ${ZONE_LABELS[pass.zone]} (${percent(pass.share)}).`,
      );
    }
    if (r.avgHoldPass !== null) {
      lines.push(`Wartet an der 5er im Schnitt ${formatNumber(r.avgHoldPass)} s bis zum Pass.`);
    }
    const run = r.sequences[0];
    if (run) {
      lines.push(
        `Torwart läuft am häufigsten ${run.zones.map((z) => ZONE_LABELS[z]).join(' → ')} (${percent(run.share)}).`,
      );
    }
    if (r.dwell) {
      lines.push(`Torwart bleibt im Schnitt ${formatNumber(r.dwell.mean)} s stehen.`);
    }
    return lines;
  });

  protected readonly headToHead = computed(() => {
    const otherId = this.other();
    if (!otherId) {
      return null;
    }
    // Stretch by stretch, as positions may have been swapped during a game.
    const games = this.store.gamesOf(this.id()).flatMap((game) => {
      const parts = gameParts(game).flatMap((part) => {
        const mine = roleIn(part.lineup, this.id());
        const theirs = roleIn(part.lineup, otherId);
        return mine && theirs && theirs.team !== mine.team ? [{part, mine, theirs}] : [];
      });
      return parts.length > 0 ? [{game, team: parts[0]!.theirs.team, parts}] : [];
    });
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let shots = 0;
    let goals = 0;
    let shotsAgainst = 0;
    let goalsAgainst = 0;
    for (const {game, team, parts} of games) {
      const own = team === 'home' ? game.scoreHome : game.scoreAway;
      const their = team === 'home' ? game.scoreAway : game.scoreHome;
      if (own > their) {
        wins++;
      }
      else if (own < their) {
        losses++;
      }
      else {
        draws++;
      }
      // The other player's shots when this player defended, and the other way round.
      for (const {part, mine, theirs} of parts) {
        if (mine.positions.defense && theirs.positions.attack) {
          const list = slicePositions(part.teams[theirs.team], theirs.positions).shots ?? [];
          shots += list.length;
          goals += list.filter((s) => s.scored).length;
        }
        if (mine.positions.attack && theirs.positions.defense) {
          const list = slicePositions(part.teams[mine.team], mine.positions).shots ?? [];
          shotsAgainst += list.length;
          goalsAgainst += list.filter((s) => s.scored).length;
        }
      }
    }
    const name = this.store.player(otherId)?.name ?? '?';
    const me = this.player()?.name ?? '?';
    const lines = [
      shots > 0 ? `${name} traf gegen ${me} ${goals} von ${shots} Schüssen.` : '',
      shotsAgainst > 0
      ? `${me} traf gegen ${name} ${goalsAgainst} von ${shotsAgainst} Schüssen.`
      : '',
    ].filter(Boolean);
    return {
      name,
      wins,
      draws,
      losses,
      lines,
      games: games.map(({game}) => ({
        id: game.id,
        title: game.title,
        date: formatDate(game.playedAt.slice(0, 10)),
        score: `${game.scoreHome}:${game.scoreAway}`,
      })),
    };
  });

  protected pick(event: Event): void {
    this.other.set((event.target as HTMLSelectElement).value || null);
  }
}

function percent(share: number): string {
  return `${formatNumber(share * 100, 0)} %`;
}
