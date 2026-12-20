import { signal } from '@angular/core';

/** Capture only the source picture. Cloned tracks can stop independently of the camera. */
export class SourceRecorder {
  readonly error = signal('');
  private recorder: MediaRecorder | null = null;
  started = 0;
  private finished: Promise<File> | null = null;
  private stopTracks: () => void = () => {};
  private paint: (() => void) | null = null;

  start(video: HTMLVideoElement, onEnd: () => void): boolean {
    if (this.recorder) return false;
    this.error.set('');
    try {
      let stream: MediaStream;
      if (video.srcObject instanceof MediaStream) {
        stream = new MediaStream(video.srcObject.getVideoTracks().map((t) => t.clone()));
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d')!;
        this.paint = () => context.drawImage(video, 0, 0);
        this.paint();
        stream = canvas.captureStream(60);
      }
      this.stopTracks = () => {
        this.paint = null;
        stream.getTracks().forEach((t) => t.stop());
      };
      const mimeType = ['video/webm;codecs=vp8', 'video/mp4', 'video/webm'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      if (!mimeType || !stream.getVideoTracks().length) throw new Error();
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
      this.recorder = recorder;
      const parts: Blob[] = [];
      const name =
        'Kicker-' +
        new Date().toISOString().replaceAll(':', '-') +
        (mimeType.startsWith('video/mp4') ? '.mp4' : '.webm');
      this.finished = new Promise((resolve) => {
        recorder.ondataavailable = (event) => {
          if (event.data.size) parts.push(event.data);
        };
        recorder.onstop = () => {
          resolve(new File(parts, name, { type: mimeType.split(';')[0]! }));
          if (this.recorder === recorder) onEnd();
        };
        recorder.onerror = () => {
          this.error.set('Aufnahme wurde unterbrochen. Die Datei kann unvollständig sein.');
        };
      });
      this.started = performance.now() / 1000;
      recorder.start(1000);
      return true;
    } catch {
      this.stopTracks();
      this.paint = null;
      this.recorder = null;
      this.error.set('Videoaufnahme ist in diesem Browser für diese Quelle nicht verfügbar.');
      return false;
    }
  }

  frame() {
    this.paint?.();
  }

  async stop(): Promise<File | null> {
    const recorder = this.recorder;
    if (!recorder) return null;
    this.recorder = null;
    if (recorder.state !== 'inactive') recorder.stop();
    this.stopTracks();
    this.stopTracks = () => {};
    const finished = this.finished!;
    this.finished = null;
    const file = await finished;
    if (file.size) return file;
    this.error.set('Die Aufnahme hat keine Videobilder geliefert.');
    return null;
  }
}
