import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import {Icon} from '../shared/icon';
import {LIVE_PROFILE} from './examples';
import type {Calibration} from '../vision/calibration';
import type {FrameResult} from '../vision/frame-analyzer';
import {DEFAULT_APPEARANCE} from './table-renderer';
import {LIVE_MOTION_MAX_DELAY, LiveMotion} from './live-motion';
import type {VideoIndex} from './video-index';
import type {GoalChapter} from './goal-chapters';
import {replayMotion} from './goal-review';
import type {Situation} from './situation';
import {StageGestures} from './stage-gestures';
import {OVERVIEW, sourceView} from './simulator-camera';
import {CAMERA_PRESETS, TableSimulator} from './table-simulator';

/** A second camera on the measured table. No physics or second video analysis. */
@Component({
  selector: 'app-live-table',
  imports: [Icon],
  template: `
    <div
      #surface
      class="surface"
      role="img"
      aria-label="Erkannte Spielstellung in 3D"
      (pointerdown)="gestures.pointer($event, 'down', table)"
      (pointermove)="gestures.pointer($event, 'move', table)"
      (pointerup)="gestures.pointer($event, 'up', table)"
      (pointercancel)="gestures.pointer($event, 'up', table)"
      (wheel)="gestures.wheel($event, table)"
      (contextmenu)="$event.preventDefault()"
    ></div>
    <div class="view-controls">
      <span
        ><app-icon name="cube" [size]="16" />
        {{ frozen() ? 'Standbild · Tisch außer Sicht' : '3D' }}</span
      >
      <select
        aria-label="3D-Perspektive"
        #view
        (change)="changeView(view.value)"
        [value]="viewName()"
      >
        <option value="custom" disabled>Freie Ansicht</option>
        @for (preset of presets; track preset.label) {
          <option [value]="preset.label">{{ preset.label }}</option>
        }
      </select>
    </div>
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      min-width: 0;
      width: 100%;
      aspect-ratio: 16/9;
      border-radius: var(--radius);
      overflow: hidden;
      background: #0b1413;
      box-shadow: var(--shadow);
    }
    .surface {
      position: absolute;
      inset: 0;
      cursor: grab;
      touch-action: none;
    }
    .surface:active {
      cursor: grabbing;
    }
    .view-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      position: absolute;
      inset: 0.5rem 0.6rem auto;
      pointer-events: none;
      color: #eef3f0;
    }
    span,
    select {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.3rem 0.6rem;
      background: rgba(8, 12, 10, 0.82);
      border: 1px solid #ffffff24;
      border-radius: var(--radius-sm);
      font-size: 0.82rem;
      font-weight: 600;
      color: inherit;
    }
    select {
      width: auto;
      min-height: 2rem;
      pointer-events: auto;
      cursor: pointer;
      color-scheme: dark;
    }
  `,
})
export class LiveTable {
  private readonly profile = inject(LIVE_PROFILE);
  readonly calibration = input.required<Calibration>();
  readonly aspect = input.required<number>();
  private readonly surface = viewChild.required<ElementRef<HTMLElement>>('surface');
  protected readonly gestures = new StageGestures(() => true);
  protected readonly table = new TableSimulator(this.profile, OVERVIEW, 'landscape');
  private readonly aligned = computed(() =>
    sourceView(this.profile, this.calibration(), this.aspect()),
  );
  protected readonly presets = [
    {label: 'Wie im Bild ausrichten', view: () => this.aligned()},
    {label: 'Übersicht', view: () => OVERVIEW},
    ...CAMERA_PRESETS,
  ];
  readonly appearance = input(DEFAULT_APPEARANCE);
  readonly clockRate = input(1);
  readonly video = input.required<HTMLVideoElement>();
  readonly index = input<VideoIndex | null>(null);
  readonly goal = input<GoalChapter | null>(null);
  readonly factor = input(1);
  private readonly playback = computed(() => {
    const goal = this.goal();
    return goal ? replayMotion(goal, this.profile, this.factor()) : null;
  });
  private readonly motion = new LiveMotion(this.profile);
  protected readonly frozen = signal(false);
  private ballColor?: Calibration['ballColor'];
  private last: Situation | null = null;
  private drawHandle = 0;
  private arrival = 0;
  private time = 0;

  constructor() {
    effect(() => this.table.setAppearance(this.appearance()));
    let previous: Calibration | undefined;
    effect(() => {
      const current = this.calibration();
      if (previous && previous !== current) this.reset();
      previous = current;
      this.table.setView(this.aligned(), true);
    });
    effect(() => {
      const canvas = this.table.canvas;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      this.surface().nativeElement.replaceChildren(canvas);
    });
    effect(() => {
      this.table.view();
      if (this.last) this.table.renderSituation(this.last, this.renderColors());
    });
    inject(DestroyRef).onDestroy(() => {
      this.reset();
      this.table.stop();
    });
  }

  reset(): void {
    cancelAnimationFrame(this.drawHandle);
    this.drawHandle = 0;
    this.last = null;
    this.ballColor = undefined;
    this.frozen.set(false);
    this.motion.reset();
  }

  show(result: FrameResult): void {
    this.time = result.time;
    this.arrival = performance.now();
    const pose = this.motion.update(result);
    this.frozen.set(!!result.outsideView);
    if (result.outsideView) {
      // Stop any pending animation too. Seeking into a cut may recover the
      // last table observation from the index even without live history.
      cancelAnimationFrame(this.drawHandle);
      this.drawHandle = 0;
      const last = this.recordedAt(result.time * this.factor()) ?? this.motion.sample(result.time);
      if (last && last !== this.last) this.draw(last);
      return;
    }
    this.ballColor = result.detectedColor;
    if (!this.clockRate()) {
      cancelAnimationFrame(this.drawHandle);
      this.drawHandle = 0;
      // A paused seek can land in the middle of a frame. Use its presentation
      // timestamp, including the updated position from a late seek preview.
      this.draw(this.recordedAt(result.time * this.factor()) ?? pose);
    } else if (!this.drawHandle) this.drawHandle = requestAnimationFrame(this.animate);
  }

  /** A replay with a media clock but no live frame loop. */
  drawAt(mediaTime: number): boolean {
    const pose = this.recordedAt(mediaTime);
    if (!pose) return false;
    this.frozen.set(!!this.index()?.pose(mediaTime / this.factor())?.outsideView);
    if (pose !== this.last) this.draw(pose);
    return true;
  }

  private recordedAt(mediaTime: number): Situation | null {
    const replay = this.playback();
    return replay ? replay(mediaTime) : (this.index()?.sample(mediaTime) ?? null);
  }

  private readonly animate = (now: number) => {
    this.drawHandle = 0;
    const rate = this.clockRate();
    const ahead = rate ? (Math.max(0, now - this.arrival) * rate) / 1000 : LIVE_MOTION_MAX_DELAY;
    const mediaTime = rate ? this.video().currentTime : this.time * this.factor();
    const indexed = this.recordedAt(mediaTime);
    const pose = indexed ?? this.motion.sample(this.time + ahead);
    if (pose && pose !== this.last) this.draw(pose);
    if (
      ahead < LIVE_MOTION_MAX_DELAY ||
      ((this.goal() || indexed) && rate && !this.video().paused)
    ) {
      this.drawHandle = requestAnimationFrame(this.animate);
    }
  };

  private renderColors(): Calibration {
    const cal = this.calibration();
    return cal.ballColor || !this.ballColor ? cal : {...cal, ballColor: this.ballColor};
  }
  private draw(pose: Situation): void {
    this.last = pose;
    this.table.renderSituation(pose, this.renderColors());
  }

  protected viewName(): string {
    const current = this.table.view();
    return (
      this.presets.find((p) => {
        const v = p.view(this.profile);
        return (
          Math.abs(v.azimuth - current.azimuth) < 0.001 &&
          v.elevation === current.elevation &&
          v.zoom === current.zoom
        );
      })?.label ?? 'custom'
    );
  }

  protected changeView(name: string): void {
    const preset = this.presets.find((p) => p.label === name);
    if (preset) this.table.setView(preset.view(this.profile), true);
  }
}
