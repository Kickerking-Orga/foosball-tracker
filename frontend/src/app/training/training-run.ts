import { computed, signal } from '@angular/core';
import type { ScanMessage, ScanRequest } from '../live/goal-chapters';
import { relativeFrame } from '../live/match-stats';
import { SourceRecorder } from '../live/source-recorder';
import { Sound } from '../live/sound';
import type { FrameResult } from '../vision/frame-analyzer';
import { Scouting } from '../vision/scouting';
import { TargetVoice } from './target-voice';
import {
  attemptsFor,
  configOf,
  randomTarget,
  reconcile,
  summary,
  type Attempt,
  type TrainingConfig,
  type TrainingView,
  type TrainingSession,
} from './training';

type ScanResult = { attempts: Attempt[]; frames: number };
type LiveSource = Exclude<TrainingSession['source'], 'file'>;

/** A series has its own clock and stats. The game archive never sees it. */
export class TrainingRun {
  readonly session = signal<TrainingSession | null>(null);
  readonly file = signal<File | null>(null);
  readonly live = signal(false);
  readonly processing = signal(false);
  readonly scanning = signal(false);
  readonly progress = signal(0);
  readonly elapsed = signal(0);
  readonly outsideView = signal(false);
  readonly tally = computed(() => summary(this.session()?.attempts ?? []));
  readonly review = computed(() => !this.live() && !this.processing() && this.session());
  readonly capture = new SourceRecorder();
  readonly error = signal('');
  readonly cue = computed(() => this.session()?.cues?.at(-1));
  voice?: TargetVoice;
  private stats?: Scouting;
  private geometry?: TrainingView;
  private cancelScan?: () => void;
  private disposed = false;
  private sound?: Sound;
  private beep = false;
  private lastUpdate = 0;

  start(
    config: TrainingConfig,
    source: LiveSource,
    geometry: TrainingView,
    video: HTMLVideoElement,
    beep: boolean,
    onEnd: () => void,
    voice: SpeechSynthesisVoice | null = null,
  ) {
    if (this.session()) return;
    this.error.set('');
    if (!this.capture.start(video, onEnd)) {
      this.error.set(this.capture.error());
      return;
    }
    this.geometry = geometry;
    this.stats = new Scouting(geometry.profile, config.team, true);
    this.lastUpdate = 0;
    this.elapsed.set(0);
    this.outsideView.set(false);
    this.beep = beep;
    if (this.beep) {
      try {
        this.sound ??= new Sound();
        this.sound.enable();
      } catch {
        this.beep = false;
        this.error.set('Signalton nicht verfügbar. Die Aufnahme läuft weiter.');
      }
    }
    this.live.set(true);
    this.session.set({ ...emptySession(config, source), hasVideo: true, view: geometry });
    if (this.session()!.randomTargets) {
      this.voice = voice ? new TargetVoice(voice) : undefined;
      this.nextTarget();
    }
  }

  /** Use the time the target is issued, not that of the older camera frame which triggered it. */
  nextTarget() {
    const current = this.session();
    if (!this.live() || !current?.randomTargets) return;
    const previous = this.cue();
    const time = previous
      ? Math.max(this.elapsed() + 0.001, performance.now() / 1000 - this.capture.started)
      : 0;
    const target = randomTarget(previous?.target);
    this.session.set({ ...current, cues: [...(current.cues ?? []), { time, target }] });
    this.voice?.say(target);
  }

  observe(result: FrameResult) {
    if (!this.live() || result.time < this.capture.started) return;
    const frame = relativeFrame(result, this.capture.started);
    this.outsideView.set(!!frame.outsideView);
    this.stats!.add(frame);
    if (frame.time - this.lastUpdate < 0.25 && !frame.event) return;
    this.lastUpdate = frame.time;
    this.elapsed.set(frame.time);
    this.refresh();
  }

  private refresh() {
    const current = this.session()!;
    const attempts = attemptsFor(this.stats!.snapshot(), current);
    const previous = this.tally().known;
    this.session.set({ ...current, attempts });
    const last = attempts.at(-1);
    const cue = this.cue();
    if (cue && last && attempts.length > current.attempts.length && last.time >= cue.time) {
      this.nextTarget();
    }
    if (this.beep && this.tally().known > previous) {
      const reached = this.tally().known === current.count;
      this.sound?.beep(reached ? 1600 : 880, reached ? 0.35 : 0.08);
    }
  }

  async stop() {
    if (!this.live()) return;
    this.processing.set(true);
    this.live.set(false);
    this.voice?.stop();
    this.voice = undefined;
    this.refresh();
    const duration = Math.max(this.elapsed(), performance.now() / 1000 - this.capture.started);
    const file = await this.capture.stop();
    if (this.disposed) return;
    this.file.set(file);
    if (this.capture.error()) this.error.set(this.capture.error());
    let current = { ...this.session()!, duration, hasVideo: !!file };
    if (file) {
      this.session.set(current);
      this.progress.set(0);
      this.scanning.set(true);
      const measured = await this.scan({ ...this.geometry!, file, factor: 1 }, current);
      if (this.disposed) return;
      if (measured)
        current = {
          ...current,
          attempts: reconcile(current.attempts, measured.attempts),
          recordedFrames: measured.frames,
          scanned: true,
        };
      this.scanning.set(false);
    }
    this.stats = undefined;
    this.geometry = undefined;
    this.session.set(current);
    this.processing.set(false);
  }

  /** Reuse the file's existing index. All times refer to the untrimmed source. */
  fromFile(
    config: TrainingConfig,
    file: File,
    start: number,
    end: number,
    attempts: Attempt[],
    scanned: boolean,
    view: TrainingView,
  ) {
    if (this.session() || end <= start) return;
    this.error.set('');
    this.file.set(file);
    this.session.set({
      ...emptySession(config, 'file'),
      start,
      duration: end - start,
      attempts,
      scanned,
      view,
    });
  }

  private scan(request: ScanRequest, current: TrainingSession) {
    return new Promise<ScanResult | null>((resolve) => {
      let worker: Worker | undefined;
      const finish = (result: ScanResult | null) => {
        worker?.terminate();
        this.cancelScan = undefined;
        resolve(result);
      };
      this.cancelScan = () => finish(null);
      try {
        worker = new Worker(new URL('../live/video-scan.worker', import.meta.url), {
          type: 'module',
        });
        worker.onerror = () => finish(null);
        worker.onmessage = ({ data }: MessageEvent<ScanMessage>) => {
          if (data.type === 'progress') this.progress.set(data.time);
          if (data.type === 'unavailable') finish(null);
          if (data.type === 'done')
            finish({
              attempts: attemptsFor(data.teams[current.team], current),
              frames: data.frames,
            });
        };
        worker.postMessage({ ...request, training: true, statsOnly: true });
      } catch {
        finish(null);
      }
    });
  }

  skipScan() {
    this.cancelScan?.();
  }

  clear() {
    this.file.set(null);
    this.session.set(null);
    this.error.set('');
  }

  dispose() {
    this.disposed = true;
    this.live.set(false);
    this.voice?.stop();
    this.cancelScan?.();
    void this.capture.stop();
    this.sound?.dispose();
  }
}

function emptySession(config: TrainingConfig, source: TrainingSession['source']): TrainingSession {
  return {
    ...configOf(config),
    id: crypto.randomUUID(),
    date: new Date().toISOString(),
    source,
    attempts: [],
    start: 0,
    duration: 0,
    comment: '',
    hasVideo: false,
    scanned: false,
  };
}
