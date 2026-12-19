import {signal} from '@angular/core';
import type {Rgb} from '../vision/color';
import type {FrameResult, TableProjection} from '../vision/frame-analyzer';
import {laneAt} from '../vision/lanes';
import {shotCrossing, type ShotEvent} from '../vision/shot-detector';
import type {TableProfile, Team} from '../vision/table';
import type {FrameSource} from './scene-clipper';

export interface ReplayFrame {
  image: ImageBitmap;
  result: FrameResult;
}

export interface ReplayClip {
  frames: ReplayFrame[];
  projection: TableProjection;
  colors: Record<Team, Rgb>;
  event: ShotEvent;
  /** Gap the shot went through (mm), null if it went through none that was open. */
  chosenWidth: number | null;
  /** Widest gap open for a direct shot from where the ball was played (mm). */
  bestWidth: number | null;
}

/** Seconds kept before the start of a shot and after its end. */
const BEFORE_SHOT = 1.2;
const AFTER_SHOT = 0.6;
/** The ring buffer reaches this far back (s). */
const BUFFER_SECONDS = 3;
/** Frames are stored at most this often, so a 240 fps video does not fill the memory (s). */
const MIN_FRAME_INTERVAL = 1 / 45;
/** Stored frames are scaled down to this width; plenty for a replay, light on the memory. */
const REPLAY_WIDTH = 400;

/**
 * Keeps the last seconds of analysed frames and, after every shot, cuts them into a replay clip
 * with the lanes that were open when the ball was played.
 */
export class ReplayRecorder implements FrameSource {
  readonly clip = signal<ReplayClip | null>(null);
  private buffer: ReplayFrame[] = [];
  private waiting: {
    event: ShotEvent;
    until: number;
    projection: TableProjection;
    colors: Record<Team, Rgb>;
  } | null = null;
  private lastStored = -Infinity;
  private disposed = false;

  constructor(private readonly profile: TableProfile) {
  }

  /**
   * A small copy of the picture on screen for the buffer, taken right away – its analysis comes
   * later; null if the last copy is too recent.
   */
  capture(source: HTMLVideoElement, time: number): Promise<ImageBitmap> | null {
    if (time - this.lastStored < MIN_FRAME_INTERVAL && time >= this.lastStored) {
      return null;
    }
    this.lastStored = time;
    const width = Math.min(REPLAY_WIDTH, source.videoWidth);
    return createImageBitmap(source, {
      resizeWidth: width,
      resizeHeight: Math.round((source.videoHeight * width) / source.videoWidth),
    });
  }

  /** Stores a captured picture together with its analysis. */
  add(image: Promise<ImageBitmap>, result: FrameResult): void {
    void image.then((bitmap) => this.store({image: bitmap, result}));
  }

  /** A shot was played: the clip is cut once the frames after it are in. */
  shot(
    event: ShotEvent,
    result: FrameResult,
    projection: TableProjection,
    colors: Record<Team, Rgb>,
  ): void {
    this.waiting = {event, until: result.time + AFTER_SHOT, projection, colors};
  }

  /** Stream time of the newest buffered frame. */
  get newest(): number {
    return this.buffer[this.buffer.length - 1]?.result.time ?? -Infinity;
  }

  /** Buffered pictures between two stream times, oldest first; valid until the next frame comes in. */
  framesBetween(from: number, to: number): { image: ImageBitmap; time: number }[] {
    return this.buffer
      .filter((f) => f.result.time >= from && f.result.time <= to)
      .map((f) => ({image: f.image, time: f.result.time}));
  }

  /** Drops the buffered frames, e.g. when the analysis restarts with another projection. */
  clearBuffer(): void {
    this.waiting = null;
    this.lastStored = -Infinity;
    this.buffer.forEach((f) => this.release(f));
    this.buffer = [];
  }

  dispose(): void {
    this.disposed = true;
    this.clearBuffer();
    this.clip()?.frames.forEach((f) => f.image.close());
    this.clip.set(null);
  }

  private store(frame: ReplayFrame): void {
    if (this.disposed) {
      frame.image.close();
      return;
    }
    // A rewound video starts the buffer afresh.
    const last = this.buffer[this.buffer.length - 1];
    if (last && frame.result.time < last.result.time) {
      this.buffer.forEach((f) => this.release(f));
      this.buffer = [];
    }
    this.buffer.push(frame);
    while (
      this.buffer.length > 0 &&
      frame.result.time - this.buffer[0]!.result.time > BUFFER_SECONDS
      ) {
      this.release(this.buffer.shift()!);
    }
    const waiting = this.waiting;
    if (waiting && frame.result.time >= waiting.until) {
      this.waiting = null;
      this.cut(waiting.event, waiting.projection, waiting.colors);
    }
  }

  private cut(event: ShotEvent, projection: TableProjection, colors: Record<Team, Rgb>): void {
    const frames = this.buffer.filter(
      (f) => f.result.time >= event.time - BEFORE_SHOT && f.result.time <= event.time + 10,
    );
    if (frames.length === 0) {
      return;
    }
    const previous = this.clip();
    this.clip.set({frames, projection, colors, event, ...this.gaps(event, frames)});
    previous?.frames.forEach((f) => {
      if (!this.buffer.includes(f)) {
        f.image.close();
      }
    });
  }

  /** Open gaps at the moment the ball was played, and the one the shot went through. */
  private gaps(
    event: ShotEvent,
    frames: ReplayFrame[],
  ): Pick<ReplayClip, 'chosenWidth' | 'bestWidth'> {
    const before = frames.filter((f) => f.result.time <= event.time && f.result.lanes);
    const lanes =
      before[before.length - 1]?.result.lanes?.lanes.filter((l) => l.kind === 'shot') ?? [];
    const y = shotCrossing(this.profile, event);
    return {
      bestWidth: lanes.length > 0 ? Math.max(...lanes.map((l) => l.width)) : null,
      chosenWidth: y === null ? null : (laneAt(lanes, y)?.width ?? null),
    };
  }

  /** Frames still shown in the current replay must stay usable. */
  private release(frame: ReplayFrame): void {
    if (!this.clip()?.frames.includes(frame)) {
      frame.image.close();
    }
  }
}
