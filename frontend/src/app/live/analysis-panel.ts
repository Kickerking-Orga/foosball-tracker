import {Component, input, model, output} from '@angular/core';
import {formatNumber} from '../core/format';
import type {LiveSettings} from './live-storage';

type LineKey = 'shots' | 'bankShots' | 'passes' | 'bestPositions' | 'trail';

/** Every kind of line in the picture can be switched off on its own; colours as drawn. */
const LINES: { key: LineKey; label: string; color: string }[] = [
  {key: 'shots', label: 'Schüsse', color: 'rgb(46, 204, 113)'},
  {key: 'bankShots', label: 'Bandenschüsse (Torwart & 2er)', color: 'rgb(241, 196, 15)'},
  {key: 'passes', label: 'Pässe (vom 2er nur auf die 3er)', color: 'rgb(52, 152, 219)'},
  {key: 'bestPositions', label: 'Beste Ballposition', color: 'rgb(255, 255, 255)'},
  {key: 'trail', label: 'Ballspur', color: 'rgb(255, 159, 67)'},
];

/** Which lines are drawn, and the rarely needed settings of the analysis. */
@Component({
             selector: 'app-analysis-panel',
             template: `
               @let s = settings();
               <section class="card stack">
                 <label class="switch">
                   <input
                     type="checkbox"
                     [checked]="s.lines"
                     (change)="changed.emit({ lines: checked($event) })"
                   />
                   <strong>Linien anzeigen</strong>
                 </label>
                 @for (line of lines; track line.key) {
                   <label class="switch" [class.muted]="line.key !== 'trail' && !s.lines">
                     <input
                       type="checkbox"
                       [checked]="s[line.key]"
                       [disabled]="line.key !== 'trail' && !s.lines"
                       (change)="showLine(line.key, checked($event))"
                     />
                     <span class="line-label">
            <span class="line-swatch" [style.background]="line.color"></span>{{ line.label }}
          </span>
                   </label>
                 }
                 <label class="slider-field wide" [class.muted]="!s.bestPositions || !s.lines">
                   Beste Positionen je Spielzug
                   <input
                     type="range"
                     min="1"
                     max="5"
                     step="1"
                     [value]="s.bestPositionCount"
                     [disabled]="!s.bestPositions || !s.lines"
                     (change)="changed.emit({ bestPositionCount: numberValue($event) })"
                   />
                   <output>{{ s.bestPositionCount }}</output>
                 </label>
                 <details class="table-view">
                   <summary>Was zeigen die Linien?</summary>
                   <p class="small">
                     Grün = Schusskanal, Gelb = Bandenschuss, Blau = Pass. Am Ball ballbreit, am Ziel so breit
                     wie die offene Lücke. Eigene und gegnerische Figuren blockieren.
                   </p>
                   <p class="small">
                     Beste Ballposition: Die weiße Linie zeigt, wie weit die Figur am Ball ihn entlang der
                     Stange mitnehmen kann. Die Ringe markieren, von wo Schuss, Bande oder Pass die größte
                     Lücke haben (z. B. für einen Pin-Shot), gestrichelt die Bahn von dort. Unter dem Bild
                     steht, wie weit du ziehen oder schieben musst – bei der aktuellen Stellung der Gegner.
                   </p>
                 </details>
               </section>
               <details class="card">
                 <summary>
                   Einstellungen
                   <span class="muted small">{{ video() ? 'Zeitlupe, Tempo, ' : '' }}Auflösung, Ton</span>
                 </summary>
                 <div class="details-body stack">
                   @if (video()) {
                     <div class="field">
                       Zeitlupe
                       <div class="segmented">
                         @for (factor of [1, 4, 8]; track factor) {
                           <button
                             type="button"
                             [class.active]="slowMotion() === factor"
                             (click)="slowMotion.set(factor)"
                           >
                             {{ factor === 1 ? 'keine' : factor + '×' }}
                           </button>
                         }
                       </div>
                       <span class="muted small">
              Für Zeitlupen-Videos, sonst stimmen Tempo und Zeiten nicht.
            </span>
                     </div>
                     <div class="field">
                       Abspieltempo
                       <div class="segmented">
                         @for (rate of [1, 0.5, 0.25]; track rate) {
                           <button
                             type="button"
                             [class.active]="playbackRate() === rate"
                             (click)="rateChanged.emit(rate)"
                           >
                             {{ formatNumber(rate, rate === 1 ? 0 : 2) }}×
                           </button>
                         }
                       </div>
                     </div>
                   }
                   <div class="field">
                     Analyse-Auflösung
                     <div class="segmented">
                       @for (width of [320, 480, 640]; track width) {
                         <button
                           type="button"
                           [class.active]="s.processingWidth === width"
                           (click)="changed.emit({ processingWidth: width })"
                         >
                           {{ width }} px
                         </button>
                       }
                     </div>
                   </div>
                   <label class="switch">
                     <input
                       type="checkbox"
                       [checked]="s.gapSignal"
                       (change)="changed.emit({ gapSignal: checked($event) })"
                     />
                     <span class="line-label">Ton, wenn die gerade Lücke offen ist</span>
                   </label>
                 </div>
               </details>
             `,
           })
export class AnalysisPanel {
  readonly settings = input.required<LiveSettings>();
  /** An opened video: its slow-motion factor and playback rate can be set. */
  readonly video = input(false);
  readonly slowMotion = model.required<number>();
  readonly playbackRate = input.required<number>();
  readonly changed = output<Partial<LiveSettings>>();
  readonly rateChanged = output<number>();

  protected readonly lines = LINES;
  protected readonly formatNumber = formatNumber;

  protected showLine(key: LineKey, on: boolean): void {
    this.changed.emit({[key]: on});
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected numberValue(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }
}
