import {Component, input, output, signal} from '@angular/core';
import {formatNumber} from '../core/format';
import type {RodMeasurement} from '../vision/table-measurement';
import {rodLabel, type Rod, type TableProfile} from '../vision/table';

/**
 * Measuring the table from the video: every rod is slid from stop to stop, the app reads the
 * stroke and the figure positions at the handle stop and writes them as `table-config.ts` lines.
 */
@Component({
             selector: 'app-measure-panel',
             template: `
               <section class="card stack">
                 <p class="small">
                   Richte die Kamera von oben aus und kalibriere den Tisch. Wähle „Einmessen“ und
                   schiebe jede Stange zwei- bis dreimal langsam von Anschlag zu Anschlag.
                   „Fertig“ markiert vollständig gemessene Stangen.
                 </p>
                 <div class="row">
                   @if (active()) {
                     <button type="button" (click)="running.emit(false)">Pause</button>
                   } @else {
                     <button type="button" class="primary" (click)="running.emit(true)">Einmessen</button>
                   }
                   <button type="button" class="ghost" (click)="cleared.emit()">Zurücksetzen</button>
                 </div>
                 <table class="stat-table">
                   <thead>
                   <tr>
                     <th>Stange</th>
                     <th>Weg</th>
                     <th>Figuren am Anschlag</th>
                   </tr>
                   </thead>
                   <tbody>
                     @for (m of results(); track m.rod.index) {
                       <tr [class.complete]="m.complete">
                         <td>
                           {{ label(m.rod) }}
                           @if (m.complete) { <strong>Fertig</strong> }
                         </td>
                         <td>
                           {{ m.stroke === null ? '–' : cm(m.stroke) }}
                           <span class="muted small">({{ cm(2 * m.rod.travel) }})</span>
                         </td>
                         <td>
                           {{ m.figures ? list(m.figures) : '–' }}
                           <span class="muted small">({{ list(configured(m.rod)) }})</span>
                         </td>
                       </tr>
                     }
                   </tbody>
                 </table>
                 <p class="muted small">In Klammern stehen die bisherigen Werte aus table-config.ts. Alle Angaben in cm.</p>
                 <pre class="config-snippet" tabindex="0" aria-label="Messwerte für table-config.ts">{{ snippet() }}</pre>
                 @if (copyError()) {
                   <p class="error" role="alert">Kopieren nicht möglich. Markiere und kopiere die Werte oben von Hand.</p>
                 }
                 <button type="button" (click)="copy()">
                   {{ copied() ? 'Kopiert' : 'Für table-config.ts kopieren' }}
                 </button>
               </section>
             `,
           })
export class MeasurePanel {
  readonly results = input.required<RodMeasurement[]>();
  readonly snippet = input.required<string>();
  readonly profile = input.required<TableProfile>();
  readonly active = input(false);
  readonly running = output<boolean>();
  readonly cleared = output<void>();

  protected readonly copied = signal(false);
  protected readonly copyError = signal(false);
  protected readonly label = rodLabel;
  /** Measured in mm, shown in cm like in `table-config.ts`. */
  protected readonly cm = (mm: number) => formatNumber(mm / 10, 1);
  protected readonly list = (values: number[]) => values.map(this.cm).join(' · ');

  /** Configured figure positions at the handle stop, from the wall on the handle side. */
  protected configured(rod: Rod): number[] {
    const width = this.profile().width;
    return rod.figures
      .map((y) => (rod.team === 'home' ? y - rod.travel : width - y - rod.travel))
      .sort((a, b) => a - b);
  }

  protected async copy(): Promise<void> {
    this.copyError.set(false);
    try {
      await navigator.clipboard.writeText(this.snippet());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.copied.set(false);
      this.copyError.set(true);
    }
  }
}
