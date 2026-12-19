import {Component, computed, input} from '@angular/core';
import {formatNumber} from '../core/format';
import {
  PASS_LINE_LABELS,
  ZONE_LABELS,
  ZONES,
  type ScoutingReport,
  type Zone,
} from '../vision/scouting';

export type ScoutingView = 'goalie' | 'passes' | 'shots';

const SETUP_LABELS = {pull: 'Pull', push: 'Push', stand: 'Stand'} as const;

interface Bin {
  y: number;
  share: number;
}

/** Below this the goalie's stops count as regular (spread / mean of the dwell times). */
const REGULAR = 0.3;
const IRREGULAR = 0.6;

/**
 * A scouting report: the goalie's habits and the gaps that open against the defence, or the pass
 * options of the 5-man rod. Seen from the observer: "nah" is the side of the observer's handles.
 */
@Component({
             selector: 'app-scouting-report',
             template: `
               @let r = report();
               @switch (view()) {
                 @case ('goalie') {
                   @if (r.seconds > 0) {
                     <h3 class="chart-title">Gerade Schüsse: wie oft offen</h3>
                     <svg
                       class="scout-strip"
                       viewBox="0 0 100 16"
                       preserveAspectRatio="none"
                       role="img"
                       [attr.aria-label]="openSummary()"
                     >
                       @for (bin of r.open; track bin.y; let i = $index) {
                         <rect
                           [attr.x]="(i * 100) / r.open.length"
                           y="0"
                           [attr.width]="100 / r.open.length + 0.05"
                           height="16"
                           fill="var(--accent)"
                           [attr.fill-opacity]="0.06 + 0.94 * bin.share"
                         >
                           <title>{{ percent(bin.share) }} offen</title>
                         </rect>
                       }
                     </svg>
                     <div class="scout-thirds">
                       @for (third of openThirds(); track third.label) {
                         <div [class.best]="third.best">
                           <span class="muted small">{{ third.label }}</span>
                           <strong>{{ percent(third.share) }}</strong>
                         </div>
                       }
                     </div>
                     <div class="scout-legend muted small">
                       <span>0 %</span><span class="scout-gradient"></span><span>100 % offen</span>
                     </div>

                     <h3 class="chart-title">Lücke geht auf</h3>
                     <table class="stat-table">
                       <thead>
                       <tr>
                         <th>Drittel</th>
                         <th>wie oft</th>
                         <th>Ø offen</th>
                       </tr>
                       </thead>
                       <tbody>
                         @for (row of r.gapOpenings; track row.zone) {
                           <tr>
                             <td>{{ zoneLabels[row.zone] }}</td>
                             <td>{{ row.count }}×</td>
                             <td>{{ row.count > 0 ? formatNumber(row.meanDuration, 2) + ' s' : '–' }}</td>
                           </tr>
                         }
                       </tbody>
                     </table>

                     <h3 class="chart-title">Torwart steht</h3>
                     <svg
                       class="scout-bars"
                       viewBox="0 0 100 30"
                       preserveAspectRatio="none"
                       role="img"
                       [attr.aria-label]="goalieSummary()"
                     >
                       @for (bin of r.goalie; track bin.y; let i = $index) {
                         <rect
                           [attr.x]="(i * 100) / r.goalie.length + 0.4"
                           [attr.y]="30 - 30 * (bin.share / goalieMax())"
                           [attr.width]="100 / r.goalie.length - 0.8"
                           [attr.height]="30 * (bin.share / goalieMax())"
                           fill="var(--accent)"
                         >
                           <title>{{ percent(bin.share) }} der Zeit</title>
                         </rect>
                       }
                     </svg>
                     <div class="scout-axis muted small">
                       <span>nah</span><span>Mitte</span><span>fern</span>
                     </div>
                     <p class="small">{{ goalieSummary() }}</p>

                     <h3 class="chart-title">Bewegungsmuster</h3>
                     @if (r.sequences.length > 0) {
                       <ul class="pattern-list">
                         @for (sequence of r.sequences; track $index) {
                           <li>
                             <span>{{ sequenceLabel(sequence.zones) }}</span>
                             <span class="muted small">
                    {{ sequence.count }}× · {{ percent(sequence.share) }}
                  </span>
                           </li>
                         }
                       </ul>
                     }
                     <ul class="insight-list small">
                       @for (line of goalieInsights(); track line) {
                         <li>{{ line }}</li>
                       }
                     </ul>
                   } @else {
                     <p class="muted">
                       Noch keine Daten zur Abwehr: gezählt wird, solange die 3er des anderen Teams den Ball
                       hat.
                     </p>
                   }
                 }
                 @case ('passes') {
                   @if (r.passes > 0) {
                     @if (r.avgHoldPass !== null) {
                       <p class="small">
                         Wartet an der 5er Ø {{ formatNumber(r.avgHoldPass) }} s bis zum Pass.
                       </p>
                     }
                     <table class="stat-table">
                       <thead>
                       <tr>
                         <th>Option</th>
                         <th>Anteil</th>
                         <th>angekommen</th>
                       </tr>
                       </thead>
                       <tbody>
                         @for (option of r.passOptions; track option.line + option.zone) {
                           <tr>
                             <td>{{ lineLabels[option.line] }} · {{ zoneLabels[option.zone] }}</td>
                             <td>{{ percent(option.share) }} ({{ option.count }}×)</td>
                             <td>{{ option.successes }} / {{ option.count }}</td>
                           </tr>
                         }
                       </tbody>
                     </table>
                     <p class="small">
                       Gespielt von:
                       @for (from of r.passFrom; track from.zone; let last = $last) {
                         {{ zoneLabels[from.zone] }} {{ percent(from.share) }}{{ last ? '' : ' · ' }}
                       }
                     </p>
                     <p class="small">{{ passSummary() }}</p>
                   } @else {
                     <p class="muted">
                       Noch keine Pässe: Jeder Pass der 5er des beobachteten Teams wird mit Startposition, Art
                       (gerade, schräg, Bande), Zielbereich an der 3er und Erfolg gezählt.
                     </p>
                   }
                 }
                 @case ('shots') {
                   @if (r.shots > 0) {
                     <p class="small">{{ shotSummary() }}</p>
                     <div class="scout-thirds">
                       @for (zone of shotThirds(); track zone.label) {
                         <div [class.best]="zone.best">
                           <span class="muted small">{{ zone.label }}</span>
                           <strong>{{ percent(zone.share) }}</strong>
                           <span class="muted small">{{ zone.goals }} Tore</span>
                         </div>
                       }
                     </div>
                     <table class="stat-table">
                       <thead>
                       <tr>
                         <th>Schussart</th>
                         <th>Anteil</th>
                         <th>Tore</th>
                         <th>Ø km/h</th>
                       </tr>
                       </thead>
                       <tbody>
                         @for (type of r.shotTypes; track type.label) {
                           <tr>
                             <td>{{ type.label }}</td>
                             <td>{{ percent(type.share) }} ({{ type.count }}×)</td>
                             <td>{{ type.goals }}</td>
                             <td>{{ formatNumber(type.avgKmh) }}</td>
                           </tr>
                         }
                       </tbody>
                     </table>
                     <ul class="insight-list small">
                       @for (line of shotInsights(); track line) {
                         <li>{{ line }}</li>
                       }
                     </ul>
                   } @else {
                     <p class="muted">
                       Noch keine Schüsse: Jeder Schuss der 3er des beobachteten Teams wird mit Ziel-Drittel,
                       Schussart, Tempo und Tor gezählt.
                     </p>
                   }
                 }
               }
             `,
           })
export class ScoutingReportView {
  readonly report = input.required<ScoutingReport>();
  readonly view = input<ScoutingView>('goalie');

  protected readonly zoneLabels = ZONE_LABELS;
  protected readonly lineLabels = PASS_LINE_LABELS;
  protected readonly formatNumber = formatNumber;
  protected readonly percent = (share: number) => `${formatNumber(share * 100, 0)} %`;
  protected readonly sequenceLabel = (zones: Zone[]) =>
    zones.map((z) => ZONE_LABELS[z]).join(' → ');

  protected readonly goalieMax = computed(() =>
                                            Math.max(0.0001, ...this.report().goalie.map((b) => b.share)),
  );

  protected readonly openThirds = computed(() => {
    const thirds = thirdsOf(
      this.report().open,
      (list) => list.reduce((sum, b) => sum + b.share, 0) / Math.max(1, list.length),
    );
    const best = Math.max(...thirds);
    return thirds.map((share, i) => ({
      label: ZONE_LABELS[ZONES[i]!],
      share,
      best: share === best,
    }));
  });

  protected readonly openSummary = computed(() => {
    const best = this.openThirds().find((t) => t.best);
    return best ? `Am häufigsten offen: ${best.label} (${this.percent(best.share)})` : '';
  });

  protected readonly goalieSummary = computed(() => {
    const thirds = thirdsOf(this.report().goalie, (list) =>
      list.reduce((sum, b) => sum + b.share, 0),
    );
    const best = thirds.indexOf(Math.max(...thirds));
    return `Der Torwart steht meist ${where(ZONES[best]!)} (${this.percent(thirds[best] ?? 0)}).`;
  });

  /** The goalie's habits in plain words. */
  protected readonly goalieInsights = computed(() => {
    const report = this.report();
    const lines: string[] = [];
    for (const from of ZONES) {
      const row = report.transitions[from];
      const total = ZONES.reduce((sum, to) => sum + row[to], 0);
      if (total < 3) {
        continue;
      }
      const to = ZONES.reduce((a, b) => (row[b] > row[a] ? b : a));
      lines.push(
        `Von ${ZONE_LABELS[from]} geht er meist nach ${ZONE_LABELS[to]} (${this.percent(row[to] / total)}).`,
      );
    }
    if (report.dwell) {
      const {mean, variation} = report.dwell;
      const rhythm =
        variation < REGULAR
        ? 'sehr regelmäßig'
        : variation < IRREGULAR
          ? 'mal kürzer, mal länger'
          : 'unregelmäßig';
      lines.push(`Bleibt im Schnitt ${formatNumber(mean, 1)} s stehen – ${rhythm}.`);
    }
    if (report.followsBall !== null) {
      const share = report.followsBall;
      const verdict =
        share > 0.5
        ? 'folgt dem Ball'
        : share < 0.25
          ? 'steht eher gegenüber dem Ball'
          : 'kaum Bezug zum Ball';
      lines.push(`Steht zu ${this.percent(share)} im Drittel des Balls – ${verdict}.`);
    }
    const opening = [...report.gapOpenings].sort((a, b) => b.count - a.count)[0];
    if (opening && opening.count > 0) {
      lines.push(
        `Die Lücke geht am häufigsten ${where(opening.zone)} auf (${opening.count}×, Ø ${formatNumber(opening.meanDuration, 2)} s offen).`,
      );
    }
    if (report.goalieMoves === 0) {
      lines.push('Noch keine Bewegung zwischen den Dritteln erkannt.');
    }
    return lines;
  });

  protected readonly shotThirds = computed(() => {
    const zones = this.report().shotZones.filter((z) => z.zone !== null);
    const best = Math.max(...zones.map((z) => z.share));
    return zones.map((z) => ({
      label: ZONE_LABELS[z.zone!],
      share: z.share,
      goals: z.goals,
      best: z.share === best && best > 0,
    }));
  });

  protected readonly shotSummary = computed(() => {
    const r = this.report();
    const speed =
      r.avgKmh === null
      ? ''
      : ` · Ø ${formatNumber(r.avgKmh)} km/h, max ${formatNumber(r.maxKmh ?? 0)} km/h`;
    const hold =
      r.avgHoldShot === null
      ? ''
      : ` · wartet an der 3er Ø ${formatNumber(r.avgHoldShot)} s bis zum Schuss`;
    return `${r.shots} Schüsse · ${r.goals} Tore (${this.percent(r.goals / r.shots)})${speed}${hold}`;
  });

  /** The attacker's habits in plain words. */
  protected readonly shotInsights = computed(() => {
    const r = this.report();
    const lines: string[] = [];
    const top = [...r.shotZones].sort((a, b) => b.count - a.count)[0];
    if (top && top.count > 0) {
      lines.push(
        top.zone === null
        ? `Schießt oft daneben (${this.percent(top.share)}).`
        : `Schießt am häufigsten ${where(top.zone)} (${this.percent(top.share)}), dort ${top.goals} von ${top.count} drin.`,
      );
    }
    const wide = r.shotZones.find((z) => z.zone === null);
    if (wide && wide.count > 0 && top?.zone !== null) {
      lines.push(`Daneben: ${this.percent(wide.share)}.`);
    }
    lines.push(
      'Vorbereitung: ' +
      r.shotSetups
        .filter((s) => s.share > 0)
        .map((s) => `${SETUP_LABELS[s.setup]} ${this.percent(s.share)}`)
        .join(' · '),
    );
    const type = r.shotTypes[0];
    if (type) {
      lines.push(
        `Lieblingsschuss: ${type.label} (${this.percent(type.share)}, ${type.goals} von ${type.count} drin).`,
      );
    }
    return lines;
  });

  protected readonly passSummary = computed(() => {
    const top = this.report().passOptions[0];
    if (!top) {
      return '';
    }
    return `Häufigste Option: ${PASS_LINE_LABELS[top.line]} ${ZONE_LABELS[top.zone]} (${this.percent(top.share)}), davon ${top.successes} von ${top.count} angekommen.`;
  });
}

/** "in der Mitte", "nah", "fern" */
function where(zone: Zone): string {
  return zone === 'middle' ? 'in der Mitte' : ZONE_LABELS[zone];
}

function thirdsOf(bins: Bin[], combine: (list: Bin[]) => number): number[] {
  const size = bins.length / 3;
  return [0, 1, 2].map((t) =>
                         combine(bins.slice(Math.round(t * size), Math.round((t + 1) * size))),
  );
}
