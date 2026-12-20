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
import type {SceneClip} from '../core/models';
import {Icon} from '../shared/icon';

/** Closer than this to the moment counts as the moment itself (s). */
const AT_MOMENT = 0.05;

/** Plays a scene clip stored with a game: slow motion, picture by picture. */
@Component({
             selector: 'app-scene-clip-dialog',
             imports: [Icon],
             template: `
               <dialog #dialog class="replay-dialog" [attr.aria-label]="label()" (close)="closed.emit()">
                   <div class="row spread">
                     <h2>{{ label() }}</h2>
                     <button
                       type="button"
                       class="icon-btn ghost"
                       aria-label="Schließen"
                       (click)="dialog.close()"
                     >
                       <app-icon name="close"/>
                     </button>
                   </div>
                   <canvas #canvas class="replay-canvas" role="img" [attr.aria-label]="label()"></canvas>
                   <input
                     type="range"
                     aria-label="Position" [attr.aria-valuetext]="relative()"
                     min="0"
                     [max]="duration()"
                     step="0.01"
                     [value]="position()"
                     (input)="scrub($event)"
                   />
                   <div class="row spread">
                     <div class="row">
                       <button type="button" class="icon-btn" aria-label="Ein Bild zurück" (click)="step(-1)">
                         <app-icon name="frame-back" [size]="18"/>
                       </button>
                       <button
                         type="button"
                         class="icon-btn primary"
                         [attr.aria-label]="playing() ? 'Pause' : 'Abspielen'"
                         (click)="togglePlay()"
                       >
                         <app-icon [name]="playing() ? 'pause' : 'play'" [size]="18"/>
                       </button>
                       <button type="button" class="icon-btn" aria-label="Ein Bild vor" (click)="step(1)">
                         <app-icon name="frame-forward" [size]="18"/>
                       </button>
                     </div>
                     <div class="segmented" role="group" aria-label="Wiedergabetempo">
                       @for (s of speeds; track s) {
                         <button type="button" [class.active]="s === speed()"
                           [attr.aria-pressed]="s === speed()" (click)="speed.set(s)">
                           {{ s === 1 ? '1×' : s === 0.5 ? '½×' : '¼×' }}
                         </button>
                       }
                     </div>
                   </div>
                   <div class="row spread small">
                     <span><strong>{{ playing() ? 'Wiedergabe' : 'Standbild' }}</strong> · {{ relative() }}</span>
                     <span class="muted">Clip auf diesem Gerät</span>
                   </div>
               </dialog>
             `,
           })
export class SceneClipDialog {
  readonly clip = input.required<SceneClip>();
  /** Stream time of the scene (s). */
  readonly time = input.required<number>();
  readonly exact = input(false);
  readonly label = input.required<string>();
  readonly closed = output<void>();

  protected readonly speeds = [1, 0.5, 0.25];
  protected readonly speed = signal(0.5);
  protected readonly playing = signal(true);
  /** Seconds since the first picture. */
  protected readonly position = signal(0);
  protected readonly duration = computed(() => {
    const times = this.clip().times;
    return times[times.length - 1]! - times[0]!;
  });
  protected readonly relative = computed(() => {
    const offset = this.clip().times[0]! + this.position() - this.time();
    if (Math.abs(offset) < AT_MOMENT) {
      return 'Moment der Szene';
    }
    return `${formatNumber(Math.abs(offset), 1)} s ${offset < 0 ? 'davor' : 'danach'}`;
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private images: ImageBitmap[] = [];
  private frame = 0;
  private lastNow: number | null = null;
  private destroyed = false;

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      void this.start();
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      cancelAnimationFrame(this.frame);
      this.images.forEach((image) => image.close());
    });
  }

  protected togglePlay(): void {
    // At the end, playing starts over.
    if (!this.playing() && this.position() >= this.duration()) {
      this.position.set(0);
    }
    this.playing.set(!this.playing());
  }

  protected scrub(event: Event): void {
    this.playing.set(false);
    this.position.set(Number((event.target as HTMLInputElement).value));
    this.draw();
  }

  protected step(direction: number): void {
    this.playing.set(false);
    const times = this.clip().times;
    const index = Math.max(0, Math.min(times.length - 1, this.index() + direction));
    this.position.set(times[index]! - times[0]!);
    this.draw();
  }

  private async start(): Promise<void> {
    const images = await Promise.all(this.clip().frames.map((blob) => createImageBitmap(blob)));
    if (this.destroyed) {
      images.forEach((image) => image.close());
      return;
    }
    this.images = images;
    if (this.exact()) {
      this.playing.set(false);
      this.position.set(Math.max(0, Math.min(this.duration(), this.time() - this.clip().times[0]!)));
    }
    const canvas = this.canvas().nativeElement;
    canvas.width = this.clip().width;
    canvas.height = this.clip().height;
    const loop = (now: number) => {
      this.tick(now);
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  private tick(now: number): void {
    const elapsed = this.lastNow === null ? 0 : (now - this.lastNow) / 1000;
    this.lastNow = now;
    if (this.playing()) {
      const position = Math.min(this.duration(), this.position() + elapsed * this.speed());
      this.position.set(position);
      if (position >= this.duration()) {
        this.playing.set(false);
      }
    }
    this.draw();
  }

  /** The last picture at or before the position. */
  private index(): number {
    const times = this.clip().times;
    const time = times[0]! + this.position() + 1e-6;
    let index = 0;
    while (index < times.length - 1 && times[index + 1]! <= time) {
      index++;
    }
    return index;
  }

  private draw(): void {
    const image = this.images[this.index()];
    if (!image) {
      return;
    }
    const canvas = this.canvas().nativeElement;
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
}
