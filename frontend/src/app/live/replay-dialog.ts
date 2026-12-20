import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {formatNumber} from '../core/format';
import {Icon} from '../shared/icon';
import type {Point} from '../vision/geometry';
import {shotStyleLabel} from '../vision/shot-style';
import type {TableProfile} from '../vision/table';
import {canRecordClips, ClipRecorder} from './clip-recorder';
import {drawOverlay} from './overlay';
import type {ReplayClip} from './replay';

/** The replay is drawn at this multiple of the stored frame size, so the lines stay sharp. */
const DRAW_SCALE = 2;
const TRAIL_LENGTH = 20;
/** Gaps this close to the widest one count as the best choice (mm). */
const BEST_TOLERANCE = 5;

/** Slow-motion replay of the last shot with the lanes that were open, exportable as video. */
@Component({
             selector: 'app-replay-dialog',
             imports: [Icon],
             template: `
               <dialog #dialog class="replay-dialog" aria-label="Replay" (cancel)="onCancel($event)" (close)="closed.emit()">
                   <div class="row spread">
                     <h2>Replay</h2>
                     <button type="button" class="icon-btn ghost" aria-label="Schließen" [disabled]="exporting()" (click)="close()">
                       <app-icon name="close"/>
                     </button>
                   </div>
                   <canvas #canvas class="replay-canvas"></canvas>
                   <input
                     type="range"
                     aria-label="Position"
                     min="0"
                     [max]="duration()"
                     step="0.01"
                     [value]="position()"
                     (input)="scrub($event)"
                   />
                   <div class="row spread">
                     <button
                       type="button"
                       class="icon-btn"
                       [attr.aria-label]="playing() ? 'Pause' : 'Abspielen'"
                       (click)="playing.set(!playing())"
                     >
                       <app-icon [name]="playing() ? 'pause' : 'play'"/>
                     </button>
                     <div class="segmented">
                       @for (speed of speeds; track speed) {
                         <button
                           type="button"
                           [class.active]="speed === this.speed()"
                           [attr.aria-pressed]="speed === this.speed()"
                           (click)="this.speed.set(speed)"
                         >
                           {{ speed === 1 ? '1×' : speed === 0.5 ? '½×' : '¼×' }}
                         </button>
                       }
                     </div>
                   </div>
                   <dl class="facts">
                     <div>
                       <dt>Tempo</dt>
                       <dd>{{ formatNumber(clip().event.speedKmh) }} km/h</dd>
                     </div>
                     @if (clip().event.style; as style) {
                       <div>
                         <dt>Schussart</dt>
                         <dd>{{ styleLabel(style) }}</dd>
                       </div>
                     }
                     <div>
                       <dt>Lücke</dt>
                       <dd>{{ verdict() }}</dd>
                     </div>
                   </dl>
                   @if (canExport) {
                     <button type="button" [disabled]="exporting()" (click)="export()">
                       <app-icon name="save" [size]="18"/>
                       {{ exporting() ? 'Wird aufgenommen …' : 'Als Video speichern' }}
                     </button>
                   }
               </dialog>
             `,
           })
export class ReplayDialog {
  readonly clip = input.required<ReplayClip>();
  readonly profile = input.required<TableProfile>();
  readonly closed = output<void>();

  protected readonly speeds = [0.25, 0.5, 1];
  protected readonly speed = signal(0.25);
  protected readonly playing = signal(true);
  /** Seconds since the first frame of the clip. */
  protected readonly position = signal(0);
  protected readonly exporting = signal(false);
  protected readonly canExport = canRecordClips();
  protected readonly formatNumber = formatNumber;
  protected readonly styleLabel = shotStyleLabel;

  protected readonly duration = computed(() => {
    const frames = this.clip().frames;
    return frames[frames.length - 1]!.result.time - frames[0]!.result.time;
  });

  protected readonly verdict = computed(() => {
    const {chosenWidth, bestWidth} = this.clip();
    const cm = (mm: number) => `${formatNumber(mm / 10)} cm`;
    if (chosenWidth === null) {
      return bestWidth === null
             ? 'keine offene Lücke'
             : `durch keine offene Lücke – offen war bis ${cm(bestWidth)}`;
    }
    if (bestWidth === null || chosenWidth >= bestWidth - BEST_TOLERANCE) {
      return `${cm(chosenWidth)} – die größte offene Lücke`;
    }
    return `${cm(chosenWidth)} – die größte war ${cm(bestWidth)}`;
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly overlay = document.createElement('canvas');
  private frame = 0;
  private lastNow: number | null = null;
  private onEnd: (() => void) | null = null;

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      const loop = (now: number) => {
        this.frame = requestAnimationFrame(loop);
        this.tick(now);
      };
      this.frame = requestAnimationFrame(loop);
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
  }

  protected scrub(event: Event): void {
    this.playing.set(false);
    this.position.set(Number((event.target as HTMLInputElement).value));
  }

  protected onCancel(event: Event): void {
    if (this.exporting()) event.preventDefault();
  }

  protected close(): void {
    if (!this.exporting()) {
      this.dialog().nativeElement.close();
    }
  }

  /** Plays the clip once from the start at the chosen speed and saves it as a video. */
  protected async export(): Promise<void> {
    this.exporting.set(true);
    this.position.set(0);
    this.playing.set(true);
    this.draw();
    const recorder = new ClipRecorder(this.canvas().nativeElement);
    await new Promise<void>((resolve) => (this.onEnd = resolve));
    await recorder.stopAndDownload('kicker-replay');
    this.exporting.set(false);
  }

  private tick(now: number): void {
    const dt = this.lastNow === null ? 0 : (now - this.lastNow) / 1000;
    this.lastNow = now;
    if (this.playing()) {
      let position = this.position() + dt * this.speed();
      if (position > this.duration()) {
        position = 0;
        this.onEnd?.();
        this.onEnd = null;
      }
      this.position.set(position);
    }
    this.draw();
  }

  private draw(): void {
    const {frames, projection, colors} = this.clip();
    const time = frames[0]!.result.time + this.position();
    let index = 0;
    while (index < frames.length - 1 && frames[index + 1]!.result.time <= time) {
      index++;
    }
    const {image, result} = frames[index]!;

    const canvas = this.canvas().nativeElement;
    const width = image.width * DRAW_SCALE;
    const height = image.height * DRAW_SCALE;
    for (const c of [canvas, this.overlay]) {
      if (c.width !== width) {
        c.width = width;
      }
      if (c.height !== height) {
        c.height = height;
      }
    }
    const trail: Point[] = frames
      .slice(Math.max(0, index - TRAIL_LENGTH), index + 1)
      .flatMap((f) => (f.result.tracked ? [f.result.tracked] : []));
    drawOverlay(this.overlay.getContext('2d')!, {
      result,
      projection,
      profile: this.profile(),
      colors,
      trail,
    });
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, width, height);
    ctx.drawImage(this.overlay, 0, 0);
  }
}
