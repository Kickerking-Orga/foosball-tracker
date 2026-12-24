import {Component, inject, input, model, output} from '@angular/core';
import {Icon, type IconName} from '../shared/icon';
import type {HelperChoice, HelperName} from '../vision/net-runtime';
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

const MODES: {key: HelperChoice['mode']; label: string}[] = [
  {key: 'off', label: 'Aus'},
  {key: 'auto', label: 'Automatisch'},
  {key: 'all', label: 'Alles'},
];
const NETS: {key: HelperName; label: string}[] = [
  {key: 'hidden', label: 'Verdeckten Ball schätzen'},
  {key: 'ball', label: 'Unscharfen und halb verdeckten Ball suchen'},
  {key: 'grip', label: 'Griff ansehen (unterscheidet Jet und Pinshot)'},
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
  protected readonly modes = MODES;
  protected readonly nets = NETS;

  protected showLine(key: LineKey, on: boolean): void {
    this.changed.emit({[key]: on});
  }

  protected setHelpers(change: Partial<HelperChoice>): void {
    this.changed.emit({helpers: {...this.settings().helpers, ...change}});
  }

  protected switchNet(name: HelperName, on: boolean): void {
    const off = this.settings().helpers.off.filter((other) => other !== name);
    this.setHelpers({off: on ? off : [...off, name]});
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected numberValue(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }
}
