import { Component, computed, input } from '@angular/core';
import { formatNumber } from '../core/format';
import type { TableProfile } from '../vision/table';
import { CAMERA_PRESETS, type TableSimulator } from './table-simulator';

/** Camera presets and status for the simulator. */
@Component({
  selector: 'app-simulator-panel',
  template: `
    @let sim = simulator();
    <section class="card stack">
      <label class="field">
        Kameraperspektive
        <select #camera (change)="applyPreset(+camera.value)">
          <option value="-1" disabled [selected]="!activePreset()">Freie Ansicht</option>
          @for (preset of cameraPresets; track preset.label; let i = $index) {
            <option [value]="i" [selected]="activePreset() === preset">{{ preset.label }}</option>
          }
        </select>
      </label>
      <div class="small">
        Wurf (Soll):
        <strong>{{
          sim.lastThrowKmh() === null ? '–' : formatNumber(sim.lastThrowKmh()!) + ' km/h'
        }}</strong>
      </div>
      <p class="muted small">
        Ball antippen setzt ihn, schnell wischen schießt. Figur ziehen verschiebt die Stange; Stange
        antippen klappt sie hoch oder runter. Zwei Finger drehen und zoomen die Ansicht. Am Rechner
        dreht Rechtsklick-Ziehen, das Mausrad zoomt. Echte Tore: Heim
        {{ sim.goals().home }} : {{ sim.goals().away }} Gast.
      </p>
    </section>
  `,
})
export class SimulatorPanel {
  readonly simulator = input.required<TableSimulator>();
  readonly profile = input.required<TableProfile>();

  protected readonly cameraPresets = CAMERA_PRESETS;
  protected readonly activePreset = computed(() => this.simulator().matchingPreset());
  protected readonly formatNumber = formatNumber;

  protected applyPreset(index: number): void {
    const preset = this.cameraPresets[index];
    if (preset) {
      this.simulator().setView(preset.view(this.profile()));
    }
  }
}
