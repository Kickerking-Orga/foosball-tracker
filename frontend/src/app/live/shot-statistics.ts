import {Component, computed, input, signal} from '@angular/core';
import {formatNumber} from '../core/format';
import {ZONE_LABELS, ZONES, type Zone} from '../vision/scouting';
import {shotStyleLabel} from '../vision/shot-style';
import {rodLabel, type Team} from '../vision/table';
import type {RecordedShot} from './shot-log';

type TeamFilter = 'all' | Team;

interface RodRow {
  index: number;
  label: string;
  shots: RecordedShot[];
  goals: number;
  avgKmh: number;
  maxKmh: number;
  /** Share of the shots per third of the goal, and wide. */
  zones: { zone: Zone | null; share: number; count: number }[];
}

interface Dot {
  x: number;
  y: number;
  goal: boolean;
  label: string;
}

// Chart geometry in viewBox units; the SVGs scale to the panel width.
const WIDTH = 340;
const LABEL_WIDTH = 96;
const VALUE_WIDTH = 44;
const ROW_HEIGHT = 26;
const AXIS_HEIGHT = 22;
const PLOT_HEIGHT = 120;

/**
 * Statistics of the recorded shots: key figures, speed per rod (each shot a dot, filled = goal),
 * where the shots went per rod, and the shots over time – with a team filter above everything.
 * One hue only; goal or not is told by filled and hollow dots, so nothing depends on colour.
 */
@Component({
             selector: 'app-shot-statistics',
             template: `
               <div class="segmented">
                 @for (option of filters; track option.value) {
                   <button
                     type="button"
                     [class.active]="filter() === option.value" [attr.aria-pressed]="filter() === option.value"
                     (click)="filter.set(option.value)"
                   >
                     {{ option.label }}
                   </button>
                 }
               </div>

               @if (shots().length === 0) {
                 <p class="muted">Keine Schüsse für diese Auswahl.</p>
               } @else {
                 <div class="stat-tiles">
                   <div class="stat">
                     <span class="stat-label">Schüsse</span>
                     <span class="stat-value">{{ shots().length }}</span>
                   </div>
                   <div class="stat">
                     <span class="stat-label">Tore</span>
                     <span class="stat-value"
                     >{{ goals() }} <small>({{ percent(goals() / shots().length) }})</small></span
                     >
                   </div>
                   <div class="stat">
                     <span class="stat-label">Ø Tempo</span>
                     <span class="stat-value">{{ formatNumber(avgKmh()) }} <small>km/h</small></span>
                   </div>
                   <div class="stat">
                     <span class="stat-label">Schnellster</span>
                     <span class="stat-value">{{ formatNumber(maxKmh()) }} <small>km/h</small></span>
                   </div>
                 </div>

                 <h3 class="chart-title">Tempo je Stange <span class="muted small">(km/h)</span></h3>
                 <div class="chart-legend small muted">
        <span
        ><svg width="10" height="10"><circle cx="5" cy="5" r="4" class="dot-goal"/></svg>
          Tor</span
        >
                   <span
                   ><svg width="10" height="10"><circle cx="5" cy="5" r="3.5" class="dot-miss"/></svg> kein
          Tor</span
                   >
                 </div>
                 <svg
                   class="shot-chart"
                   [attr.viewBox]="'0 0 ' + width + ' ' + stripHeight()"
                   role="img"
                   [attr.aria-label]="
          'Tempo je Stange, schnellster Schuss ' + formatNumber(maxKmh()) + ' km/h'
        "
                 >
                   @for (tick of speedTicks(); track tick) {
                     <line
                       class="chart-grid"
                       [attr.x1]="speedX(tick)"
                       [attr.x2]="speedX(tick)"
                       y1="0"
                       [attr.y2]="stripHeight() - axisHeight"
                     />
                     <text
                       class="chart-axis"
                       [attr.x]="speedX(tick)"
                       [attr.y]="stripHeight() - 6"
                       text-anchor="middle"
                     >
                       {{ tick }}
                     </text>
                   }
                   @for (row of rows(); track row.index; let i = $index) {
                     <text class="chart-label" x="0" [attr.y]="i * rowHeight + rowHeight / 2 + 4">
                       {{ row.label }}
                     </text>
                     <text
                       class="chart-label"
                       [attr.x]="width"
                       [attr.y]="i * rowHeight + rowHeight / 2 + 4"
                       text-anchor="end"
                     >
                       Ø {{ formatNumber(row.avgKmh, 0) }}
                     </text>
                     @for (dot of stripDots(row, i); track $index) {
                       <g class="chart-dot" tabindex="0" [attr.aria-label]="dot.label">
                         <circle [attr.cx]="dot.x" [attr.cy]="dot.y" r="12" class="chart-hit">
                           <title>{{ dot.label }}</title>
                         </circle>
                         <circle
                           [attr.cx]="dot.x"
                           [attr.cy]="dot.y"
                           r="4.5"
                           [attr.class]="dot.goal ? 'dot-goal' : 'dot-miss'"
                         />
                       </g>
                     }
                   }
                 </svg>

                 <h3 class="chart-title">Wohin je Stange</h3>
                 <p class="muted small">Drittel des Tors aus Sicht des Schützen: nah = seine Griffseite.</p>
                 <table class="zone-grid">
                   <thead>
                   <tr>
                     <th></th>
                     @for (zone of zoneColumns; track zone.label) {
                       <th>{{ zone.label }}</th>
                     }
                   </tr>
                   </thead>
                   <tbody>
                     @for (row of rows(); track row.index) {
                       <tr>
                         <th>{{ row.label }}</th>
                         @for (cell of row.zones; track $index) {
                           <td
                             [style.--share]="cell.share"
                             [attr.title]="
                    row.label +
                    ' · ' +
                    zoneName(cell.zone) +
                    ': ' +
                    cell.count +
                    ' von ' +
                    row.shots.length
                  "
                           >
                             {{ cell.count > 0 ? percent(cell.share) : '–' }}
                           </td>
                         }
                       </tr>
                     }
                   </tbody>
                 </table>

                 <h3 class="chart-title">Verlauf <span class="muted small">(km/h über die Zeit)</span></h3>
                 <svg
                   class="shot-chart"
                   [attr.viewBox]="'0 0 ' + width + ' ' + (plotHeight + axisHeight)"
                   role="img"
                   [attr.aria-label]="'Tempo aller ' + shots().length + ' Schüsse über die Zeit'"
                 >
                   @for (tick of speedTicks(); track tick) {
                     <line
                       class="chart-grid"
                       [attr.x1]="timeLeft"
                       [attr.x2]="width"
                       [attr.y1]="timeY(tick)"
                       [attr.y2]="timeY(tick)"
                     />
                     <text class="chart-axis" x="0" [attr.y]="timeY(tick) + 4">{{ tick }}</text>
                   }
                   @for (tick of timeTicks(); track tick) {
                     <text
                       class="chart-axis"
                       [attr.x]="timeX(tick)"
                       [attr.y]="plotHeight + axisHeight - 6"
                       [attr.text-anchor]="timeX(tick) > width - 24 ? 'end' : 'middle'"
                     >
                       {{ formatNumber(tick, tick % 1 ? 1 : 0) }} s
                     </text>
                   }
                   @for (dot of timeDots(); track $index) {
                     <g class="chart-dot" tabindex="0" [attr.aria-label]="dot.label">
                       <circle [attr.cx]="dot.x" [attr.cy]="dot.y" r="12" class="chart-hit">
                         <title>{{ dot.label }}</title>
                       </circle>
                       <circle
                         [attr.cx]="dot.x"
                         [attr.cy]="dot.y"
                         r="4.5"
                         [attr.class]="dot.goal ? 'dot-goal' : 'dot-miss'"
                       />
                     </g>
                   }
                 </svg>

                 <table class="stat-table">
                   <thead>
                   <tr>
                     <th>Stange</th>
                     <th>Schüsse</th>
                     <th>Tore</th>
                     <th>Quote</th>
                     <th>Ø km/h</th>
                     <th>max</th>
                   </tr>
                   </thead>
                   <tbody>
                     @for (row of rows(); track row.index) {
                       <tr>
                         <td>{{ row.label }}</td>
                         <td>{{ row.shots.length }}</td>
                         <td>{{ row.goals }}</td>
                         <td>{{ percent(row.goals / row.shots.length) }}</td>
                         <td>{{ formatNumber(row.avgKmh) }}</td>
                         <td>{{ formatNumber(row.maxKmh) }}</td>
                       </tr>
                     }
                   </tbody>
                 </table>

                 @if (styles().length > 0) {
                   <table class="stat-table">
                     <thead>
                     <tr>
                       <th>Schussart</th>
                       <th>Schüsse</th>
                       <th>Tore</th>
                       <th>Ø km/h</th>
                     </tr>
                     </thead>
                     <tbody>
                       @for (style of styles(); track style.label) {
                         <tr>
                           <td>{{ style.label }}</td>
                           <td>{{ style.count }}</td>
                           <td>{{ style.goals }}</td>
                           <td>{{ formatNumber(style.avgKmh) }}</td>
                         </tr>
                       }
                     </tbody>
                   </table>
                 }
               }
             `,
           })
export class ShotStatistics {
  readonly recorded = input.required<RecordedShot[]>();

  protected readonly filter = signal<TeamFilter>('all');
  protected readonly filters: { value: TeamFilter; label: string }[] = [
    {value: 'all', label: 'Beide'},
    {value: 'home', label: 'Heim'},
    {value: 'away', label: 'Gast'},
  ];
  protected readonly zoneColumns = [...ZONES, null].map((zone) => ({
    zone,
    label: zoneName(zone),
  }));
  protected readonly zoneName = zoneName;
  protected readonly formatNumber = formatNumber;
  protected readonly percent = (share: number) => `${formatNumber(share * 100, 0)} %`;
  protected readonly width = WIDTH;
  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly axisHeight = AXIS_HEIGHT;
  protected readonly valueWidth = VALUE_WIDTH;
  protected readonly plotHeight = PLOT_HEIGHT;
  protected readonly timeLeft = 28;

  protected readonly shots = computed(() => {
    const filter = this.filter();
    return this.recorded()
      .filter((s) => s.event.rod && (filter === 'all' || s.event.rod.team === filter))
      .sort((a, b) => a.event.time - b.event.time);
  });
  protected readonly goals = computed(() => this.shots().filter((s) => s.scored).length);
  protected readonly avgKmh = computed(() => average(this.shots().map((s) => s.event.speedKmh)));
  protected readonly maxKmh = computed(() =>
                                         Math.max(...this.shots().map((s) => s.event.speedKmh)),
  );

  /** Rods with shots, in table order from the home goal. */
  protected readonly rows = computed<RodRow[]>(() => {
    const groups = new Map<number, RecordedShot[]>();
    for (const shot of this.shots()) {
      const index = shot.event.rod!.index;
      groups.set(index, [...(groups.get(index) ?? []), shot]);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, shots]) => {
        const speeds = shots.map((s) => s.event.speedKmh);
        return {
          index,
          label: rodLabel(shots[0]!.event.rod!),
          shots,
          goals: shots.filter((s) => s.scored).length,
          avgKmh: average(speeds),
          maxKmh: Math.max(...speeds),
          zones: [...ZONES, null].map((zone) => {
            const count = shots.filter((s) => s.zone === zone).length;
            return {zone, count, share: count / shots.length};
          }),
        };
      });
  });

  /** Speed axis up to the next 10 km/h above the fastest shot, at least 40. */
  protected readonly speedMax = computed(() => Math.max(40, Math.ceil(this.maxKmh() / 10) * 10));
  protected readonly speedTicks = computed(() => {
    const step = this.speedMax() > 60 ? 20 : 10;
    return Array.from({length: Math.floor(this.speedMax() / step) + 1}, (_, i) => i * step);
  });
  protected readonly stripHeight = computed(() => this.rows().length * ROW_HEIGHT + AXIS_HEIGHT);

  private readonly timeRange = computed(() => {
    const times = this.shots().map((s) => s.event.time);
    const start = Math.min(...times);
    return {start, span: Math.max(1, Math.max(...times) - start)};
  });
  protected readonly timeTicks = computed(() => {
    const {span} = this.timeRange();
    const step = niceStep(span / 4);
    return Array.from({length: Math.floor(span / step) + 1}, (_, i) => i * step);
  });

  protected speedX(kmh: number): number {
    return LABEL_WIDTH + (kmh / this.speedMax()) * (WIDTH - LABEL_WIDTH - VALUE_WIDTH);
  }

  protected timeX(seconds: number): number {
    return this.timeLeft + 6 + (seconds / this.timeRange().span) * (WIDTH - this.timeLeft - 12);
  }

  protected timeY(kmh: number): number {
    return 6 + (1 - kmh / this.speedMax()) * (PLOT_HEIGHT - 12);
  }

  protected stripDots(row: RodRow, i: number): Dot[] {
    // A little vertical spread, always the same for the same shot, so equal speeds stay visible.
    return row.shots.map((shot, k) => ({
      x: this.speedX(shot.event.speedKmh),
      y: i * ROW_HEIGHT + ROW_HEIGHT / 2 + (((k * 7) % 5) - 2) * 2,
      goal: shot.scored,
      label: describe(shot),
    }));
  }

  protected readonly timeDots = computed<Dot[]>(() =>
                                                  this.shots().map((shot) => ({
                                                    x: this.timeX(shot.event.time - this.timeRange().start),
                                                    y: this.timeY(shot.event.speedKmh),
                                                    goal: shot.scored,
                                                    label: `${formatNumber(shot.event.time - this.timeRange().start, 1)} s · ${describe(shot)}`,
                                                  })),
  );

  protected readonly styles = computed(() => {
    const groups = new Map<string, RecordedShot[]>();
    for (const shot of this.shots()) {
      if (!shot.event.style) {
        continue;
      }
      const label = shotStyleLabel(shot.event.style);
      groups.set(label, [...(groups.get(label) ?? []), shot]);
    }
    return [...groups.entries()]
      .map(([label, list]) => ({
        label,
        count: list.length,
        goals: list.filter((s) => s.scored).length,
        avgKmh: average(list.map((s) => s.event.speedKmh)),
      }))
      .sort((a, b) => b.count - a.count);
  });
}

function zoneName(zone: Zone | null): string {
  return zone === null ? 'daneben' : ZONE_LABELS[zone];
}

function describe(shot: RecordedShot): string {
  return [
    rodLabel(shot.event.rod!),
    `${formatNumber(shot.event.speedKmh)} km/h`,
    zoneName(shot.zone),
    shot.scored ? 'Tor' : 'kein Tor',
  ].join(' · ');
}

function average(values: number[]): number {
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

/** 1, 2, 5, 10, 20, 50 … */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}
