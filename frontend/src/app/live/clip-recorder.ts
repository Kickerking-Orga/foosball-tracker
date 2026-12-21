import {Subject} from 'rxjs';
import {signal} from '@angular/core';

/** Container formats in order of preference: MP4 plays everywhere, WebM is what Chrome records. */
export const exportedClips = new Subject<File>();

const FORMATS = [
  {mimeType: 'video/mp4;codecs=avc1', extension: 'mp4'},
  {mimeType: 'video/mp4', extension: 'mp4'},
  {mimeType: 'video/webm;codecs=vp9', extension: 'webm'},
  {mimeType: 'video/webm', extension: 'webm'},
];
/** Recorded pictures are at most this wide (px). */
const PICTURE_MAX_WIDTH = 1280;

export function canRecordClips(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!pickFormat();
}

/** Records what is drawn on a canvas into a video file. */
export class ClipRecorder {
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private readonly format = pickFormat()!;

  constructor(canvas: HTMLCanvasElement, fps = 30) {
    this.recorder = new MediaRecorder(canvas.captureStream(fps), {
      mimeType: this.format.mimeType,
      videoBitsPerSecond: 8_000_000,
    });
    this.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };
    this.recorder.start(1000);
  }

  /** Stops and saves the clip as a download named after the current time. */
  async stopAndDownload(name: string): Promise<void> {
    const stopped = new Promise((resolve) => (this.recorder.onstop = resolve));
    this.recorder.stop();
    await stopped;
    const blob = new Blob(this.chunks, {type: this.format.mimeType});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}-${timestamp()}.${this.format.extension}`;
    link.click();
    exportedClips.next(new File([blob], link.download, {type:blob.type}));
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

/** Records the video picture with the lines drawn over it; a second tap saves the file. */
export class PictureRecorder {
  readonly recording = signal(false);
  private recorder: ClipRecorder | null = null;
  private readonly canvas = document.createElement('canvas');
  private layers: CanvasImageSource[] = [];

  start(video: HTMLVideoElement, overlay: HTMLCanvasElement): void {
    const scale = Math.min(1, PICTURE_MAX_WIDTH / Math.max(1, video.videoWidth));
    this.canvas.width = Math.round(video.videoWidth * scale);
    this.canvas.height = Math.round(video.videoHeight * scale);
    this.layers = [video, overlay];
    this.paint();
    this.recorder = new ClipRecorder(this.canvas);
    this.recording.set(true);
  }

  /** Adds the current picture; called for every new video frame. */
  frame(): void {
    if (this.recorder) {
      this.paint();
    }
  }

  /** Stops and saves the recording as a download. */
  async stop(name: string): Promise<void> {
    const recorder = this.recorder;
    if (!recorder) {
      return;
    }
    this.recorder = null;
    this.recording.set(false);
    await recorder.stopAndDownload(name);
  }

  private paint(): void {
    const ctx = this.canvas.getContext('2d')!;
    const {width, height} = this.canvas;
    for (const layer of this.layers) {
      ctx.drawImage(layer, 0, 0, width, height);
    }
  }
}

function pickFormat(): (typeof FORMATS)[number] | undefined {
  return FORMATS.find((f) => MediaRecorder.isTypeSupported(f.mimeType));
}

/** 2026-11-12-2015 */
function timestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}
