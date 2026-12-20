import {Component, computed, inject, input, signal} from '@angular/core';
import {Router, RouterLink} from '@angular/router';
import {formatNumber} from '../core/format';
import {ScoutingStore} from '../core/scouting-store';
import {Icon} from '../shared/icon';
import {TABLE} from '../vision/active-table';
import {scoutingReport, ZONE_LABELS} from '../vision/scouting';
import {figures, ratings, START_RATING, type PlayerFigures} from './player-stats';
import {POSITION_LABELS} from './player-summary';

interface Row {
  label: string;
  values: [string, string];
}

const percent = (value: number | null) =>
  value === null ? '–' : `${formatNumber(value * 100, 0)} %`;
const number = (value: number | null, unit = '') =>
  value === null ? '–' : `${formatNumber(value)}${unit}`;

/** Two players side by side: rating, attack, passing and defence figures from all their data. */
@Component({
             selector: 'app-players-compare',
             imports: [RouterLink, Icon],
             template: `
               <main class="page stack">
                 <header class="page-header">
                   <h1>Spieler vergleichen</h1>
                   <a routerLink="/players" class="link back-link">
                     <app-icon name="back" [size]="18"/>Spieler
                   </a>
                 </header>
                 <section class="card stack">
                   <div class="lineup">
                     @for (slot of slots; track slot) {
                       <select [attr.aria-label]="'Spieler ' + (slot + 1)" (change)="pick(slot, $event)">
                         <option value="" [selected]="!selected()[slot]">– Spieler wählen –</option>
                         @for (player of store.players(); track player.id) {
                           <option [value]="player.id" [selected]="player.id === selected()[slot]">
                             {{ player.name }}
                           </option>
                         }
                       </select>
                     }
                   </div>
                   @if (rows(); as rows) {
                     <table class="stat-table player-comparison">
                       <thead>
                       <tr>
                         <th scope="col">Merkmal</th>
                         <th scope="col">{{ names()[0] }}</th>
                         <th scope="col">{{ names()[1] }}</th>
                       </tr>
                       </thead>
                       <tbody>
                         @for (row of rows; track row.label) {
                           <tr>
                             <th scope="row">{{ row.label }}</th>
                             <td>{{ row.values[0] }}</td>
                             <td>{{ row.values[1] }}</td>
                           </tr>
                         }
                       </tbody>
                     </table>
                     <p class="muted small">
                       Torquote, Tempo und Wartezeit beim Schuss beziehen sich auf die 3er.
                       Lücken und Gegentore stammen aus Spielen in der Abwehr.
                     </p>
                   } @else {
                     <p class="muted small" role="status">
                       @if (store.players().length < 2) {
                         Ein Vergleich braucht zwei Spieler.
                         <a routerLink="/players">Weitere Spieler anlegen</a>
                       } @else {
                         Wähle zwei verschiedene Spieler aus, um ihre Statistik zu vergleichen.
                       }
                     </p>
                   }
                 </section>
               </main>
             `,
           })
export class PlayersCompare {
  /** Query parameters `a` and `b`. */
  readonly a = input<string>();
  readonly b = input<string>();

  protected readonly store = inject(ScoutingStore);
  private readonly router = inject(Router);
  protected readonly slots = [0, 1] as const;
  private readonly picked = signal<[string | null, string | null] | null>(null);
  protected readonly selected = computed(
    () => this.picked() ?? [this.a() ?? null, this.b() ?? null],
  );
  protected readonly names = computed(() =>
                                        this.selected().map((id) => (id && this.store.player(id)?.name) || '–'),
  );

  protected readonly rows = computed<Row[] | null>(() => {
    const [a, b] = this.selected();
    if (!a || !b || a === b || !this.store.player(a) || !this.store.player(b)) {
      return null;
    }
    this.store.games();
    this.store.recordings();
    const all = ratings(this.store.games());
    const column = (id: string) => {
      const data = this.store.profile(id);
      const opponent = this.store.opponentProfile(id);
      const f: PlayerFigures | null = data ? figures(data, opponent, TABLE) : null;
      const report = data ? scoutingReport(data, TABLE) : null;
      const zone = report
                   ? [...report.shotZones].filter((z) => z.zone).sort((x, y) => y.count - x.count)[0]
                   : undefined;
      const run = report?.sequences[0];
      const notes = this.store.notesOf(id);
      const unique = (kind: string) =>
        new Set(notes.filter((n) => n.kind === kind).map((n) => n.insightKey ?? n.id)).size;
      const player = this.store.player(id);
      return [
        player ? POSITION_LABELS[player.position] : '–',
        String(this.store.gamesOf(id).length),
        formatNumber(all.get(id)?.rating ?? START_RATING, 0),
        f ? `${percent(f.goalRate)} (${f.shots})` : '–',
        number(f?.kmh ?? null, ' km/h'),
        number(f?.holdShot ?? null, ' s'),
        zone?.zone ? `${ZONE_LABELS[zone.zone]} (${percent(zone.share)})` : '–',
        f ? `${percent(f.passRate)} (${f.passes})` : '–',
        number(f?.holdPass ?? null, ' s'),
        run ? `${run.zones.map((z) => ZONE_LABELS[z]).join(' → ')} (${percent(run.share)})` : '–',
        percent(f?.openShare ?? null),
        percent(f?.concededRate ?? null),
        `${unique('strength')} / ${unique('weakness')}`,
      ];
    };
    const [left, right] = [column(a), column(b)];
    const labels = [
      'Position',
      'Spiele',
      'Wertung',
      'Torquote 3er',
      'Ø Tempo 3er',
      'Ø Wartezeit an der 3er',
      'Schießt meist',
      'Pässe 5 → 3 angekommen',
      'Ø Wartezeit an der 5er',
      'Torwart läuft meist',
      'Gerade Lücken offen',
      'Gegentore je Schuss',
      'Stärken / Schwächen',
    ];
    return labels.map((label, i) => ({label, values: [left[i]!, right[i]!]}));
  });

  protected pick(slot: 0 | 1, event: Event): void {
    const id = (event.target as HTMLSelectElement).value || null;
    const next = [...this.selected()] as [string | null, string | null];
    next[slot] = id;
    this.picked.set(next);
    void this.router.navigate([], {
      queryParams: {a: next[0] ?? undefined, b: next[1] ?? undefined},
      replaceUrl: true,
    });
  }
}
