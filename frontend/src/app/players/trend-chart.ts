import {Component, computed, input} from '@angular/core';
import {formatDate, formatNumber} from '../core/format';
import type {GameFigures} from './player-stats';

const WIDTH = 300;
const HEIGHT = 56;
const PAD_X = 8;
const PAD_Y = 8;

interface Metric {
  key: keyof GameFigures;
  title: string;
  format: (value: number) => string;
}

const percent = (value: number) => `${formatNumber(value * 100, 0)} %`;
const seconds = (value: number) => `${formatNumber(value)} s`;

/** Lower is better only for these; the trend text says so. */
const LOWER_IS_BETTER = new Set<keyof GameFigures>(['openShare', 'concededRate']);

const METRICS: Metric[] = [
  {key: 'rating', title: 'Wertung', format: (v) => formatNumber(v, 0)},
  {key: 'goalRate', title: 'Torquote 3er', format: percent},
  {key: 'kmh', title: 'Ø Tempo 3er (km/h)', format: (v) => formatNumber(v)},
  {key: 'holdShot', title: 'Ø Wartezeit an der 3er bis zum Schuss', format: seconds},
  {key: 'passRate', title: 'Pässe 5 → 3 angekommen', format: percent},
  {key: 'holdPass', title: 'Ø Wartezeit an der 5er bis zum Pass', format: seconds},
  {key: 'openShare', title: 'Gerade Lücken offen', format: percent},
  {key: 'concededRate', title: 'Gegentore je Schuss', format: percent},
];

interface Series {
  key: string;
  title: string;
  latest: string;
  trend: string;
  path: string;
  points: { x: number; y: number; label: string }[];
}

/**
 * The key figures of a player game by game as small line charts, one per figure – each with its
 * own scale, so no two units share an axis. Hover a point for the game; the table view below lists
 * all values.
 */
@Component({
             selector: 'app-trend-chart',
             template: `
               @if (series().length === 0) {
                 <p class="muted small">Noch keine Spiele mit diesem Spieler.</p>
               }
               <div class="trend-grid">
                 @for (s of series(); track s.key) {
                   <figure class="trend">
                     <figcaption>
                       <span class="small">{{ s.title }}</span>
                       <strong>{{ s.latest }}</strong>
                       <span class="muted small">{{ s.trend }}</span>
                     </figcaption>
                     <svg
                       class="shot-chart"
                       [attr.viewBox]="'0 0 ' + width + ' ' + height"
                       role="img"
                       [attr.aria-label]="s.title + ', zuletzt ' + s.latest"
                     >
                       <line
                         class="chart-grid"
                         [attr.x1]="0"
                         [attr.x2]="width"
                         [attr.y1]="height - 1"
                         [attr.y2]="height - 1"
                       />
                       <path class="trend-line" [attr.d]="s.path"/>
                       @for (p of s.points; track $index) {
                         <g class="chart-dot" tabindex="0">
                           <title>{{ p.label }}</title>
                           <circle class="chart-hit" [attr.cx]="p.x" [attr.cy]="p.y" r="12"/>
                           <circle class="dot-goal" [attr.cx]="p.x" [attr.cy]="p.y" r="4"/>
                         </g>
                       }
                     </svg>
                   </figure>
                 }
               </div>
               @if (series().length > 0) {
                 <details class="trend-table">
                   <summary class="small">Als Tabelle</summary>
                   <table class="stat-table">
                     <thead>
                     <tr>
                       <th>Spiel</th>
                       @for (s of series(); track s.key) {
                         <th>{{ s.title }}</th>
                       }
                     </tr>
                     </thead>
                     <tbody>
                       @for (row of table(); track row.id) {
                         <tr>
                           <td>{{ row.label }}</td>
                           @for (value of row.values; track $index) {
                             <td>{{ value }}</td>
                           }
                         </tr>
                       }
                     </tbody>
                   </table>
                 </details>
               }
             `,
           })
export class TrendChart {
  /** Oldest first. */
  readonly rows = input.required<GameFigures[]>();
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;

  private readonly metrics = computed(() =>
                                        METRICS.filter((m) => this.rows().some((r) => r[m.key] !== null)),
  );

  protected readonly series = computed<Series[]>(() => {
    const rows = this.rows();
    const step = rows.length > 1 ? (WIDTH - 2 * PAD_X) / (rows.length - 1) : 0;
    return this.metrics().map((metric) => {
      const values = rows.map((r) => r[metric.key] as number | null);
      const known = values.filter((v): v is number => v !== null);
      const min = Math.min(...known);
      const max = Math.max(...known);
      const span = max - min || 1;
      const y = (v: number) => HEIGHT - PAD_Y - ((v - min) / span) * (HEIGHT - 2 * PAD_Y);
      const points = rows.flatMap((row, i) => {
        const v = values[i];
        if (v === null || v === undefined) {
          return [];
        }
        const x = rows.length > 1 ? PAD_X + i * step : WIDTH / 2;
        const label = `${row.game.title}, ${formatDate(row.game.playedAt.slice(0, 10))}: ${metric.format(v)}`;
        return [{x, y: y(v), label}];
      });
      const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
      return {
        key: metric.key,
        title: metric.title,
        latest: metric.format(known[known.length - 1]!),
        trend: trend(known, LOWER_IS_BETTER.has(metric.key)),
        path,
        points,
      };
    });
  });

  protected readonly table = computed(() =>
                                        this.rows().map((row) => ({
                                          id: row.game.id,
                                          label: `${row.game.title} (${formatDate(row.game.playedAt.slice(0, 10))})`,
                                          values: this.metrics().map((m) => {
                                            const v = row[m.key] as number | null;
                                            return v === null ? '–' : m.format(v);
                                          }),
                                        })),
  );
}

/** Last three games against the ones before: better, worse or about the same. */
function trend(values: number[], lowerIsBetter: boolean): string {
  if (values.length < 4) {
    return `${values.length} ${values.length === 1 ? 'Spiel' : 'Spiele'}`;
  }
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const recent = mean(values.slice(-3));
  const before = mean(values.slice(0, -3));
  const change = (recent - before) / (Math.abs(before) || 1);
  if (Math.abs(change) < 0.05) {
    return 'gleichbleibend';
  }
  return change > 0 !== lowerIsBetter ? 'zuletzt besser' : 'zuletzt schwächer';
}
