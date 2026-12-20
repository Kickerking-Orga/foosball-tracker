import {Component, input, output} from '@angular/core';

/** Presentation only. The source slow-motion factor still defines analysis timestamps. */
@Component({
  selector: 'app-playback-speed',
  template: `
    <span>Tempo</span>
    <div class="segmented" role="group" aria-label="Wiedergabegeschwindigkeit">
      @for (option of options; track option.rate) {
        <button
          type="button"
          [class.active]="rate() === option.rate"
          [attr.aria-pressed]="rate() === option.rate"
          (click)="changed.emit(option.rate)"
        >
          {{ option.label }}
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      color: var(--text-secondary);
      font-size: 0.84rem;
      font-weight: 600;
    }
    .segmented {
      flex: 1;
      gap: 2px;
      padding: 3px;
    }
    .segmented button {
      padding: 0 0.4rem;
      min-height: 38px;
      min-width: 3.25rem;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .segmented button.active {
      background: var(--accent-soft);
      box-shadow: inset 0 0 0 1px var(--accent);
      color: var(--accent-strong);
    }
    @container (max-width: 18rem) {
      span {
        display: none;
      }
    }
    @media (pointer: coarse) {
      .segmented button {
        min-height: var(--tap);
      }
    }
  `,
})
export class PlaybackSpeed {
  readonly rate = input.required<number>();
  readonly changed = output<number>();
  protected readonly options = [
    {rate: 0.1, label: '0,1×'},
    {rate: 0.25, label: '0,25×'},
    {rate: 0.5, label: '0,5×'},
    {rate: 1, label: '1×'},
  ];
}
