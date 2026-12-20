import {signal} from '@angular/core';

/** Common frame rates; an estimate this close to one of them is snapped to it. */
const COMMON_RATES = [24, 25, 30, 48, 50, 60, 90, 120, 240];
const SNAP = 0.04;
/** Frame durations kept for the estimate; fewer give no estimate yet. */
const SAMPLES = {min: 5, max: 90};
/** Plausible frame durations (s); anything else comes from a seek or the loop restarting. */
const PLAUSIBLE = {min: 1 / 300, max: 0.1};
/** Until the frame rate is known, a step searches the next frame in this small increment (s). */
const FALLBACK_DURATION = 1 / 120;
/** Rate used without frame callbacks, when nothing better is known. */
const FALLBACK_RATE = 30;
/** While the video plays, the time display is refreshed this often (ms). */
const PLAYING_REFRESH_MS = 100;
/** A step gives up after this many seeks without a new frame (start or end of the video). */
const MAX_PROBES = 12;
/** A seek whose frame is not reported within this time counts as shown (ms). */
const PRESENT_TIMEOUT_MS = 500;
/** Media times closer than this belong to the same frame (s). */
const SAME_FRAME = 1e-4;

const HAS_FRAME_CALLBACK =
  typeof HTMLVideoElement !== 'undefined' &&
  'requestVideoFrameCallback' in HTMLVideoElement.prototype;

/** Frame rate from observed frame durations: the median, snapped to a common rate. */
export function estimateFrameRate(durations: number[]): number | null {
  if (durations.length < SAMPLES.min) {
    return null;
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const rate = 1 / sorted[Math.floor(sorted.length / 2)]!;
  return COMMON_RATES.find((r) => Math.abs(rate - r) / r <= SNAP) ?? rate;
}

/**
 * Time in the middle of the frame `steps` frames away, for a constant frame rate. Seeking to the
 * middle of a frame still hits it when the frame times jitter a little.
 */
export function steppedTime(time: number, frame: number, steps: number, duration: number): number {
  const last = Math.max(0, Math.ceil(duration / frame - SAME_FRAME) - 1);
  const index = Math.floor(time / frame + SAME_FRAME) + steps;
  return (Math.min(last, Math.max(0, index)) + 0.5) * frame;
}

/**
 * Steps a video exactly one frame forward or back. Browsers have no API for that: the stepper
 * seeks and reads from requestVideoFrameCallback which frame is shown, so it also works with
 * irregular frame times (phone recordings, WebM recorded in the browser). The frame rate is
 * learned while the video plays.
 */
export class FrameStepper {
  /** Media time of the frame on screen (s). */
  readonly time = signal(0);
  readonly duration = signal(0);
  /** Frames per second; null until the video played for a moment. */
  readonly frameRate = signal<number | null>(null);

  private durationHint = 0;
  private video: HTMLVideoElement | null = null;
  private durations: number[] = [];
  private previous: {mediaTime: number; presentedFrames: number} | null = null;
  private refreshedAt = 0;
  private handle = 0;
  /** Steps run one after the other, so quick taps add up instead of racing. */
  private queue: Promise<void> = Promise.resolve();

  attach(video: HTMLVideoElement, durationHint = 0): void {
    this.durationHint = durationHint;
    this.detach();
    this.video = video;
    this.durations = [];
    this.previous = null;
    this.time.set(0);
    this.duration.set(this.durationHint);
    this.frameRate.set(null);
    video.addEventListener('durationchange', this.onDuration);
    video.addEventListener('timeupdate', this.onTime);
    video.addEventListener('seeked', this.onTime);
    if (HAS_FRAME_CALLBACK) {
      this.handle = video.requestVideoFrameCallback(this.onFrame);
    }
  }

  detach(): void {
    const video = this.video;
    if (!video) {
      return;
    }
    video.removeEventListener('durationchange', this.onDuration);
    video.removeEventListener('timeupdate', this.onTime);
    video.removeEventListener('seeked', this.onTime);
    if (HAS_FRAME_CALLBACK) {
      video.cancelVideoFrameCallback(this.handle);
    }
    this.video = null;
  }

  /** Pauses and moves `frames` frames forward (positive) or back (negative). */
  step(frames: number): Promise<void> {
    this.queue = this.queue.then(() => this.run(frames));
    return this.queue;
  }

  /** Jumps to `time` (s), e.g. from the timeline; a playing video keeps playing. */
  jump(time: number): void {
    if (this.video) {
      this.video.currentTime = time;
    }
  }

  private async run(frames: number): Promise<void> {
    const video = this.video;
    if (!video || frames === 0) {
      return;
    }
    if (!HAS_FRAME_CALLBACK) {
      video.pause();
      const frame = 1 / (this.frameRate() ?? FALLBACK_RATE);
      video.currentTime = steppedTime(video.currentTime, frame, frames, video.duration);
      return;
    }
    // While playing, the time display lags behind the picture.
    let shown = this.time();
    if (!video.paused) {
      video.pause();
      shown = await this.show(video.currentTime);
    }
    for (let i = 0; i < Math.abs(frames); i++) {
      const next = frames > 0 ? await this.next(shown) : await this.before(shown);
      if (next === null) {
        break;
      }
      shown = next;
    }
    this.time.set(shown);
  }

  /** The frame after the one shown at `shown`, or null at the end. */
  private async next(shown: number): Promise<number | null> {
    const video = this.video!;
    const frame = this.frameDuration();
    // Beyond the next frame's start, but before its end even if the shown frame is short.
    let target = shown + 1.5 * frame;
    for (let probe = 0; probe < MAX_PROBES && target < this.duration(); probe++) {
      const time = await this.show(target);
      if (time > shown + SAME_FRAME) {
        return time;
      }
      target += frame / 2;
    }
    return null;
  }

  /** The frame before the one shown at `shown`, or null at the start. */
  private async before(shown: number): Promise<number | null> {
    const frame = this.frameDuration();
    // Just before the shown frame starts lies the previous one, however long it is.
    let target = shown - 0.001;
    for (let probe = 0; probe < MAX_PROBES && target >= 0; probe++) {
      const time = await this.show(target);
      if (time < shown - SAME_FRAME) {
        return time;
      }
      target -= frame / 2;
    }
    return null;
  }

  private frameDuration(): number {
    const rate = this.frameRate();
    return rate ? 1 / rate : FALLBACK_DURATION;
  }

  /** Seeks and resolves with the media time of the frame the video then shows. */
  private show(target: number): Promise<number> {
    const video = this.video!;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(video.currentTime), PRESENT_TIMEOUT_MS);
      video.requestVideoFrameCallback((_, metadata) => {
        clearTimeout(timer);
        resolve(metadata.mediaTime);
      });
      video.currentTime = target;
    });
  }

  private readonly onFrame = (now: number, metadata: VideoFrameCallbackMetadata) => {
    const video = this.video;
    if (!video) {
      return;
    }
    this.handle = video.requestVideoFrameCallback(this.onFrame);
    this.learn(metadata, video.paused);
    if (video.paused || now - this.refreshedAt >= PLAYING_REFRESH_MS) {
      this.refreshedAt = now;
      this.time.set(metadata.mediaTime);
    }
  };

  /** Frame durations from consecutive frames while playing; skipped frames are divided out. */
  private learn(metadata: VideoFrameCallbackMetadata, paused: boolean): void {
    const previous = this.previous;
    this.previous = {mediaTime: metadata.mediaTime, presentedFrames: metadata.presentedFrames};
    if (!previous || paused) {
      return;
    }
    const frames = metadata.presentedFrames - previous.presentedFrames;
    if (frames < 1) {
      return;
    }
    const duration = (metadata.mediaTime - previous.mediaTime) / frames;
    if (duration < PLAUSIBLE.min || duration > PLAUSIBLE.max) {
      return;
    }
    this.durations.push(duration);
    if (this.durations.length > SAMPLES.max) {
      this.durations.shift();
    }
    this.frameRate.set(estimateFrameRate(this.durations));
  }

  private readonly onDuration = () => {
    const duration = this.video?.duration ?? 0;
    this.duration.set(Number.isFinite(duration) && duration > 0 ? duration : this.durationHint);
  };

  private readonly onTime = () => {
    if (
      this.video &&
      (!HAS_FRAME_CALLBACK ||
        (this.video.paused && Math.abs(this.time() - this.video.currentTime) > 0.1))
    ) {
      this.time.set(this.video.currentTime);
    }
  };
}
