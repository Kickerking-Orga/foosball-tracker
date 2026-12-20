import { Component, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { LIVE_PROFILE } from '../live/examples';
import { LiveTable } from '../live/live-table';
import { VideoIndex } from '../live/video-index';
import type { TrainingView } from './training';

/** Replay just the recorded geometry. The player's corrections are independent of this scan. */
@Component({
  selector: 'app-training-table',
  imports: [LiveTable],
  viewProviders: [
    { provide: LIVE_PROFILE, useFactory: () => inject(TrainingTable).view().profile },
  ],
  template: `
    <!-- Create the simulator only once its injected profile is available. -->
    @if (view(); as geometry) {
      <app-live-table
        [video]="video()"
        [index]="index"
        [calibration]="geometry.calibration"
        [aspect]="geometry.width / geometry.height"
        [appearance]="geometry.appearance"
        [factor]="geometry.factor"
        [clockRate]="0"
      />
    }
    @if (!shown()) {
      <span class="small" role="status">
        {{
          index.status() === 'playback'
            ? '3D-Analyse in diesem Browser nicht verfügbar.'
            : index.status() === 'done'
              ? 'Für dieses Bild fehlt die Tischposition.'
              : '3D-Ansicht wird berechnet …'
        }}
      </span>
    }
  `,
  styles: `
    :host {
      display: grid;
      align-items: center;
      position: relative;
      min-width: 0;
      background: var(--page);
      border-radius: var(--radius-sm);
    }
    span {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      text-align: center;
      background: var(--surface-sunken);
      color: var(--text-secondary);
      padding: 1rem;
      border-radius: inherit;
    }
  `,
})
export class TrainingTable {
  readonly view = input.required<TrainingView>();
  readonly file = input.required<File>();
  readonly video = input.required<HTMLVideoElement>();
  readonly time = input.required<number>();
  readonly playing = input.required<boolean>();
  // A file opened on the training page has already been indexed. Only recordings
  // and reopened diary entries need their own worker and lifecycle.
  private readonly existing = inject(VideoIndex, { optional: true });
  private readonly reuse =
    this.existing?.status() === 'done' || this.existing?.status() === 'scanning';
  protected readonly index = this.reuse ? this.existing! : new VideoIndex();
  protected readonly shown = signal(false);
  private readonly table = viewChild(LiveTable);
  constructor() {
    effect((cleanup) => {
      if (this.reuse) return;
      const { calibration, profile, width, height, factor } = this.view();
      const file = this.file();
      untracked(() => this.index.start({ file, calibration, profile, width, height, factor }));
      cleanup(() => this.index.reset());
    });
    effect(() => {
      this.index.frames();
      const time = this.time(),
        table = this.table();
      if (table) this.shown.set(table.drawAt(time));
    });
    effect((cleanup) => {
      if (this.playing()) return;
      const time = this.time();
      if (!this.index.hasScanned(time))
        cleanup(
          this.index.preview(time, () => this.shown.set(this.table()?.drawAt(time) ?? false)),
        );
    });
  }
}
