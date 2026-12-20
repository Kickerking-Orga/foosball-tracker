import {Component, computed, input} from '@angular/core';
import {formatNumber} from '../core/format';
import {Icon} from '../shared/icon';
import {rodLabel, type TableProfile} from '../vision/table';
import {CAMERA_PRESETS, type CameraView, type TableSimulator} from './table-simulator';

/** The simulator's camera, its figures and raised rods, the ball. */
@Component({
             selector: 'app-simulator-panel',
             imports: [Icon],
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
                 <label class="slider-field">
                   Drehung
                   <input
                     type="range"
                     min="0"
                     max="359.5"
                     step="0.5"
                     [value]="sim.view().azimuth"
                     (input)="changeView({ azimuth: numberValue($event) })"
                   />
                   <output>{{ formatNumber(sim.view().azimuth) }}°</output>
                 </label>
                 <label class="slider-field">
                   Neigung
                   <input
                     type="range"
                     min="10"
                     max="90"
                     step="0.5"
                     [value]="sim.view().elevation"
                     (input)="changeView({ elevation: numberValue($event) })"
                   />
                   <output>{{ formatNumber(sim.view().elevation) }}°</output>
                 </label>
                 <label class="slider-field">
                   Zoom
                   <input
                     type="range"
                     min="1"
                     max="3"
                     step="0.05"
                     [value]="sim.view().zoom"
                     (input)="changeView({ zoom: numberValue($event) })"
                   />
                   <output>{{ formatNumber(sim.view().zoom) }}×</output>
                 </label>
                 <label class="switch">
                   <input
                     type="checkbox"
                     [checked]="sim.figuresMoving()"
                     (change)="sim.figuresMoving.set(checked($event))"
                   />
                   Figuren bewegen sich
                 </label>
                 <div class="field">
                   Stangen hochklappen
                   <div class="chips wrap">
                     @for (rod of profile().rods; track rod.index) {
                       <button
                         type="button"
                         class="chip"
                         [class.active]="sim.raised()[rod.index]"
                         [attr.aria-pressed]="sim.raised()[rod.index]"
                         (click)="sim.toggleRaised(rod.index)"
                       >
                         {{ rodLabel(rod) }}
                       </button>
                     }
                   </div>
                 </div>
                 <div class="row spread">
                   <button type="button" (click)="sim.resetBall()">
                     <app-icon name="ball" [size]="18"/>
                     Ball in die Mitte
                   </button>
                   <span class="small">
          Wurf (Soll):
          <strong>{{
              sim.lastThrowKmh() === null ? '–' : formatNumber(sim.lastThrowKmh()!) + ' km/h'
            }}</strong>
        </span>
                 </div>
                 <p class="muted small">
                   Ball antippen setzt ihn, schnell wischen schießt, eine Figur ziehen verschiebt die Stange,
                   eine Stange antippen klappt sie hoch oder runter. Maus: mit rechter Taste (oder Alt) ziehen
                   dreht und neigt den Tisch, Mausrad zoomt, mit gedrückter Shift-Taste geht es feiner. Echte
                   Tore im Simulator: Heim {{ sim.goals().home }} : {{ sim.goals().away }} Gast.
                 </p>
               </section>
             `,
           })
export class SimulatorPanel {
  readonly simulator = input.required<TableSimulator>();
  readonly profile = input.required<TableProfile>();

  protected readonly cameraPresets = CAMERA_PRESETS;
  protected readonly activePreset = computed(() => this.simulator().matchingPreset());
  protected readonly rodLabel = rodLabel;
  protected readonly formatNumber = formatNumber;

  protected applyPreset(index: number): void {
    const preset = this.cameraPresets[index];
    if (preset) {
      this.simulator().setView(preset.view(this.profile()));
    }
  }

  protected changeView(patch: Partial<CameraView>): void {
    const simulator = this.simulator();
    simulator.setView({...simulator.view(), ...patch});
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected numberValue(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }
}
