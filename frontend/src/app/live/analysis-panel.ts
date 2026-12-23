import {Component, inject, input, model, output} from '@angular/core';
import {Icon, type IconName} from '../shared/icon';
import type {LiveSettings} from './live-storage';
import {TableAi} from './table-ai';

type LineKey = 'shots' | 'bankShots' | 'passes' | 'bestPositions' | 'trail';

/** Every kind of line in the picture can be switched off on its own; colours as drawn. */
const LINES: {key: LineKey; label: string; icon: IconName}[] = [
  {key: 'shots', label: 'Schüsse', icon: 'arrow'},
  {key: 'bankShots', label: 'Bandenschüsse', icon: 'bank'},
  {key: 'passes', label: 'Pässe', icon: 'pass'},
  {key: 'bestPositions', label: 'Beste Ballposition', icon: 'target'},
  {key: 'trail', label: 'Ballspur', icon: 'trail'},
];

@Component({
  selector: 'app-analysis-panel',
  imports: [Icon],
  templateUrl: './analysis-panel.html',
})
export class AnalysisPanel {
  readonly settings = input.required<LiveSettings>();
  /** The source factor corrects the measurement clock of slow-motion footage. */
  readonly video = input(false);
  readonly slowMotion = model.required<number>();
  readonly changed = output<Partial<LiveSettings>>();

  protected readonly ai = inject(TableAi);
  protected readonly lines = LINES;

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
