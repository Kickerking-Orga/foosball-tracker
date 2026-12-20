import { TrainingTable } from './training-table';
import {
  Component,
  computed,
  effect,
  ElementRef,
  input,
  model,
  output,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { clockLabel } from '../live/goal-chapters';
import { PlaybackSpeed } from '../live/playback-speed';
import { Icon } from '../shared/icon';
import { ZONE_LABELS } from '../vision/scouting';
import { RESULTS, targetAt, type TrainingSession } from './training';

/** The first video's media clock drives both players. Crop to the overlap around release. */
export function replayRange(start: number, end: number, at: number | null, other: number | null) {
  if (at === null) return { start, end, offset: 0 };
  const offset = other === null ? 0 : other - at;
  return {
    start: Math.max(start, start - offset, at - 2),
    end: Math.min(end, end - offset, at + 2),
    offset,
  };
}

@Component({
  selector: 'app-training-replay',
  imports: [Icon, PlaybackSpeed, TrainingTable],
  templateUrl: './training-replay.html',
  styles: `
    :host {
      display: grid;
      gap: 0.6rem;
      container-type: inline-size;
      scroll-margin-top: 5rem;
    }
    .videos {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      gap: 0.6rem;
    }
    video {
      display: block;
      width: 100%;
      max-height: 45vh;
      background: #080d0a;
      border-radius: var(--radius-sm);
    }
    .cut {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: 0.6rem;
      align-items: center;
      font-variant-numeric: tabular-nums;
    }
    input[type='range'] {
      min-height: 1.75rem;
    }
    .field {
      flex: 1 1 12rem;
      min-width: 0;
    }
    @container (max-width: 36rem) {
      .videos {
        grid-auto-flow: row;
      }
      .videos:has(video + video) video {
        max-height: 24vh;
      }
      app-playback-speed {
        flex-basis: 100%;
      }
    }
  `,
})
export class TrainingReplay {
  readonly session = input.required<TrainingSession>();
  readonly file = input.required<File>();
  readonly selected = model<number | null>(null);
  readonly add = output<number>();
  protected readonly showTable = signal(false);
  protected readonly other = signal<number | null>(null);
  protected readonly clock = clockLabel;
  protected readonly results = RESULTS;
  protected readonly labels = ZONE_LABELS;
  protected readonly activeTarget = computed(() => targetAt(this.session().cues, this.time()));
  protected readonly url = signal('');
  protected readonly playing = signal(false);
  protected readonly rate = signal(0.5);
  protected readonly time = signal(0);
  protected readonly error = signal('');
  private readonly start = computed(() => this.session().start);
  private readonly end = computed(() => this.start() + this.session().duration);
  private readonly players = viewChildren<ElementRef<HTMLVideoElement>>('player');
  private frame = 0;
  private playback = 0;
  protected readonly reference = computed(() => {
    const time = this.other();
    if (this.selected() === null || time === this.selected()) return null;
    return this.session().attempts.some((a) => a.time === time) ? time : null;
  });
  protected readonly range = computed(() =>
    replayRange(this.start(), this.end(), this.selected(), this.reference()),
  );

  constructor() {
    effect((cleanup) => {
      const url = URL.createObjectURL(this.file());
      this.url.set(url);
      this.error.set('');
      cleanup(() => URL.revokeObjectURL(url));
    });
    effect((cleanup) => {
      const { start } = this.range();
      const players = this.players();
      this.url();
      untracked(() => this.seek(start));
      cleanup(() => {
        this.playback++;
        cancelAnimationFrame(this.frame);
        for (const p of players) p.nativeElement.pause();
      });
    });
  }

  compareWith(time: number | null) {
    this.other.set(time);
  }

  protected ready(video: HTMLVideoElement, offset: number) {
    video.playbackRate = this.rate();
    video.currentTime = this.time() + offset;
  }

  protected setRate(rate: number) {
    this.rate.set(rate);
    for (const p of this.players()) p.nativeElement.playbackRate = rate;
  }

  protected seek(time: number) {
    this.stop();
    this.time.set(time);
    for (const [i, p] of this.players().entries()) {
      if (p.nativeElement.readyState) this.ready(p.nativeElement, i ? this.range().offset : 0);
    }
  }

  protected stop() {
    this.playback++;
    cancelAnimationFrame(this.frame);
    this.playing.set(false);
    for (const p of this.players()) p.nativeElement.pause();
  }

  protected failed() {
    this.stop();
    this.error.set('Wiedergabe fehlgeschlagen. Du kannst die Versuche von Hand prüfen.');
  }

  protected async play() {
    if (this.time() >= this.range().end - 0.01) this.seek(this.range().start);
    const playback = ++this.playback;
    this.playing.set(true);
    this.error.set('');
    try {
      await Promise.all(this.players().map((p) => p.nativeElement.play()));
      if (playback === this.playback) this.sync();
    } catch {
      if (playback === this.playback) this.failed();
    }
  }

  private sync = () => {
    if (!this.playing()) return;
    const [main, compare] = this.players();
    const time = main.nativeElement.currentTime;
    const { end, offset } = this.range();
    if (time >= end || main.nativeElement.ended || compare?.nativeElement.ended) {
      this.seek(end);
      return;
    }
    this.time.set(time);
    const second = compare?.nativeElement;
    if (second && !second.seeking && Math.abs(second.currentTime - time - offset) > 0.06) {
      second.currentTime = time + offset;
    }
    this.frame = requestAnimationFrame(this.sync);
  };
}
