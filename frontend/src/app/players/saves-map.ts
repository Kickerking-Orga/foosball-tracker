import {Component, computed, input} from '@angular/core';
import {formatNumber} from '../core/format';
import {ZONE_LABELS, type ShotRecord, type Zone} from '../vision/scouting';
import {savesMap, type ShotLine} from './player-stats';

const LINE_LABELS: Record<ShotLine, string> = {
  straight: 'gerade',
  angled: 'schräg',
  bank: 'Bande',
};
const LINES: ShotLine[] = ['straight', 'angled', 'bank'];
/** Shots that went wide are not the defender's doing. */
const ZONES: Zone[] = ['near', 'middle', 'far'];

/**
 * Where a defender holds and where not: the other team's shots by third of the goal and line,
 * how many went in. The darker a cell, the more of its shots were held; every cell says it in
 * numbers too.
 */
@Component({
             selector: 'app-saves-map',
             template: `
               @if (total() === 0) {
                 <p class="muted small">Noch keine Schüsse gegen ihn beobachtet.</p>
               } @else {
                 <table class="saves-map">
                   <thead>
                   <tr>
                     <th></th>
                     @for (line of lines; track line) {
                       <th>{{ lineLabels[line] }}</th>
                     }
                   </tr>
                   </thead>
                   <tbody>
                     @for (row of rows(); track row.label) {
                       <tr>
                         <th>{{ row.label }}</th>
                         @for (cell of row.cells; track cell.line) {
                           <td
                             [style.--share]="cell.held ?? 0"
                             [class.empty]="cell.shots === 0"
                             [attr.title]="cell.title"
                           >
                             @if (cell.shots > 0) {
                               <strong>{{ percent(cell.held!) }}</strong>
                               <span class="small">{{ cell.goals }} von {{ cell.shots }} drin</span>
                             } @else {
                               –
                             }
                           </td>
                         }
                       </tr>
                     }
                   </tbody>
                 </table>
                 <p class="muted small">Anteil gehalten; je dunkler, desto mehr gehalten. Sicht der Abwehr.</p>
               }
             `,
           })
export class SavesMap {
  /** The other team's shots in the games the player defended. */
  readonly shots = input.required<ShotRecord[]>();
  protected readonly lines = LINES;
  protected readonly lineLabels = LINE_LABELS;
  protected readonly percent = (share: number) => `${formatNumber(share * 100, 0)} % gehalten`;

  protected readonly total = computed(() => this.shots().length);
  protected readonly rows = computed(() => {
    const cells = savesMap(this.shots());
    return ZONES.map((zone) => ({
      label: ZONE_LABELS[zone],
      cells: LINES.map((line) => {
        const cell = cells.find((c) => c.zone === zone && c.line === line)!;
        const held = cell.shots > 0 ? 1 - cell.goals / cell.shots : null;
        return {
          ...cell,
          held,
          title: `${ZONE_LABELS[zone]}, ${LINE_LABELS[line]}: ${cell.goals} von ${cell.shots} drin`,
        };
      }),
    }));
  });
}
