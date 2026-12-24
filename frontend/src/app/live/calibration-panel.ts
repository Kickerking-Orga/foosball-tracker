import {Component, input, output} from '@angular/core';
import {Icon} from '../shared/icon';
import {toCss} from '../vision/color';
import {BALL_COLORS, type CalibrationSession} from './calibration-session';

/** Instructions and buttons of the calibration, shown below the video so no corner is covered. */
@Component({
             selector: 'app-calibration-panel',
             imports: [Icon],
             template: `
               @let s = session();
               <section class="card calibrator-panel">
                 <p>{{ s.instruction() }}</p>
                 @if (s.autoError(); as error) {
                   <p class="error" role="alert">{{ error }}</p>
                 }
                 @if (s.draft().homeColor || s.draft().awayColor) {
                   <div class="row">
                     @if (s.draft().homeColor; as color) {
                       <span class="swatch" [style.background]="toCss(color)">Heim</span>
                     }
                     @if (s.draft().awayColor; as color) {
                       <span class="swatch" [style.background]="toCss(color)">Gast</span>
                     }
                   </div>
                 }
                 <div class="row">
                   @switch (s.step()) {
                     @case ('corners') {
                       @if (s.usingPenaltyAreas()) {
                         <button type="button" (click)="s.startCorners(false)">Spielfeldecken verwenden</button>
                       } @else {
                         <button type="button" class="primary" (click)="s.autoCorners()">
                           <app-icon name="wand" [size]="18"/>
                           Automatisch erkennen
                         </button>
                         @if (s.canUsePenaltyAreas) {
                           <button type="button" (click)="s.startCorners(true)">Strafraumecken verwenden</button>
                         }
                       }
                     }
                     @case ('homeColor') {
                       <button type="button" class="primary" (click)="s.autoColors()">
                         <app-icon name="wand" [size]="18"/>
                         Teamfarben automatisch
                       </button>
                     }
                     @case ('orientation') {
                       @if (!s.usingPenaltyAreas()) {
                         <button type="button" (click)="s.turn()">Drehen</button>
                       }
                       <button type="button" (click)="s.startCorners(s.usingPenaltyAreas())">Neu setzen</button>
                       <button type="button" (click)="s.swapSides()">Seiten tauschen</button>
                       <button type="button" class="primary" (click)="s.confirmOrientation()">Passt</button>
                     }
                     @case ('rodEnds') {
                       <button type="button" (click)="s.skipRodEnds()">Überspringen</button>
                     }
                     @case ('ball') {
                       @for (ball of ballColors; track ball.name) {
                         <button type="button" (click)="s.useBall(ball.color)">{{ ball.name }}</button>
                       }
                     }
                   }
                   @if (s.taps().length > 0) {
                     <button type="button" (click)="s.undo()">Zurück</button>
                   }
                   <button type="button" (click)="cancelled.emit()">Abbrechen</button>
                 </div>
               </section>
             `,
           })
export class CalibrationPanel {
  readonly session = input.required<CalibrationSession>();
  readonly cancelled = output<void>();
  protected readonly toCss = toCss;
  protected readonly ballColors = BALL_COLORS;
}
