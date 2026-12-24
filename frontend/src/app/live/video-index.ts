import {queueExampleScan} from './scan-queue';
import type {GameData} from '../core/models';
import type {TableProfile} from '../vision/table';
import {MatchStats, relativeFrame} from './match-stats';
import {indexedMotion, restoreRods} from './goal-review';
import {PoseTrack} from './pose-track';
import type {TimedCounter} from './score-keeper';
import {signal} from '@angular/core';
import type {FrameResult} from '../vision/frame-analyzer';
import {
  poseAt,
  type Pose,
  GoalCollector,
  type GoalChapter,
  type ScanMessage,
  type ScanRequest,
} from './goal-chapters';

// Seconds of actual play, before applying the source's slow-motion factor.
// Only present the block interior. The filter needs preceding frames to confirm rod
// movements and following frames to resolve short occlusions, even on backwards seeks.
const BLOCK_SECONDS = 1.5;
const PRE_ROLL = 0.75;
const POST_ROLL = 0.15;

/** One independent index per opened file and calibration. Never modifies the game score. */
export class VideoIndex {
  readonly goals = signal<GoalChapter[]>([]);
  readonly status = signal<'idle' | 'queued' | 'scanning' | 'paused' | 'playback' | 'done'>('idle');
  readonly teams = signal<GameData['teams'] | null>(null);
  private stats: MatchStats | null = null;
  private origin: number | null = null;
  private lastSnapshot = -Infinity;
  readonly progress = signal(0);
  private readonly omitted = signal<number[]>([]);
  readonly frames = signal(0);
  private collector: GoalCollector | null = null;
  private worker: Worker | null = null;
  private leaveQueue?: () => void;
  private request: ScanRequest | null = null;
  private context: Pose[] = [];
  private readonly track = new PoseTrack();
  /** What the score counters at the table showed (stream time, s). */
  readonly counters: TimedCounter[] = [];
  private motion: {
    block: number;
    through: number;
    sample: ReturnType<typeof indexedMotion>;
  } | null = null;
  private previewMotion: ReturnType<typeof indexedMotion> | null = null;

  /** Real-time seconds in, media timestamps out. Use the same evidence at every playback speed. */
  pose(time: number): Pose | null {
    const factor = this.request?.factor;
    if (!factor) return null;
    const mediaTime = time * factor;
    return this.track.at(mediaTime, factor) ?? poseAt({poses: this.context}, mediaTime, factor);
  }

  /** During continuous playback the observation panel can miss the only
   * exposure of a shot. Feed it the intervening measured frames in order.
   * A stalled UI can miss many frames even though the movie plays continuously.
   * LivePage resets the lower bound on the actual seeking event.
   * Times here are real seconds, as in GameAnalysis. */
  played(previous: number | null, now: number): FrameResult[] | null {
    const request = this.request;
    if (!request || !this.hasScanned(now * request.factor)) return null;
    const {profile, factor} = request;
    const end = now * factor + 0.00001;
    const from =
      previous !== null && previous <= now ? previous * factor + 0.00001 : now * factor - 0.00001;
    const poses = this.track.between(from, end);
    if (poses.some((p) => p.rods.length !== profile.rods.length)) return null;
    return poses.map((p) => {
      const rod = p.controlRod === undefined ? null : profile.rods[p.controlRod];
      return {
        time: p.time / factor,
        speed: p.speed ?? 0,
        rods: restoreRods(p, profile),
        outsideView: p.outsideView,
        estimatedPin: p.pin,
        coveredBall: p.covered,
        reconstructed: p.reconstructed,
        holding: p.holding,
        ball: p.pin || p.covered ? null : p.ball,
        tracked: p.ball,
        lanes: rod ? {rod, lanes: []} : null,
        positions: null,
        measured: null,
        straightOpen: false,
        goal: p.action?.goal ?? null,
        event: p.action?.event ?? null,
        counter: p.action?.counter,
      };
    });
  }

  fullPlay(goal: GoalChapter): GoalChapter {
    const start =
      this.goals()
        .filter((g) => g.at < goal.at)
        .at(-1)?.at ?? 0;
    // The collector has backfilled confirmed flight samples in the short chapter.
    const poses = this.track.between(start, goal.poses[0]?.time ?? goal.confirmed);
    return {...goal, start, poses: poses.concat(goal.poses.filter((p) => p.time >= start))};
  }

  /** Smooth a small window of consecutive source frames on the video clock.
   * Keep the live latency buffer only for frames the scan has not reached. */
  sample(mediaTime: number) {
    const req = this.request;
    if (!req) return null;
    if (mediaTime > this.track.end) return this.previewMotion?.(mediaTime) ?? null;
    const visibleTime = this.track.presentationTime(mediaTime);
    if (visibleTime === null) return null;
    mediaTime = visibleTime;
    const {factor, profile} = req;
    const duration = BLOCK_SECONDS * factor;
    const block = Math.floor(mediaTime / duration);
    if (block !== this.motion?.block) {
      const start = block * duration - PRE_ROLL * factor;
      const end = (block + 1) * duration + POST_ROLL * factor;
      const goals = this.goals().filter((g) => g.release < end && g.confirmed >= start);
      // A streak may be confirmed just outside this block. Include the frame that
      // reports the shot, so LiveMotion can also fill its earlier obscured frames.
      const through = Math.max(end, ...goals.map((g) => g.at + 0.00001));
      const poses = this.track.between(start, through);
      for (const goal of goals) {
        if (!goal.shot?.trail?.length) continue;
        for (let i = 0; i < poses.length; i++) {
          const time = poses[i]!.time;
          if (time >= goal.release - 0.00001 && time <= goal.at + 0.00001)
            poses[i] = poseAt(goal, time, factor) ?? poses[i]!;
        }
      }
      this.motion = {block, through, sample: indexedMotion(poses, profile, factor, goals)};
    }
    return this.motion.sample(mediaTime) ?? this.previewMotion?.(mediaTime) ?? null;
  }

  /** A paused picture can switch from the seek preview to the full scan once
   * the latter has enough following frames to resolve a short occlusion. */
  hasScanned(mediaTime: number): boolean {
    return (
      this.status() === 'done' ||
      (this.frames() > 0 && this.track.end >= mediaTime + POST_ROLL * (this.request?.factor ?? 1))
    );
  }

  preview(mediaTime: number, refresh: () => void): () => void {
    const request = this.request;
    if (!request || mediaTime < 0.1 || this.pose(mediaTime / request.factor)) return () => {};
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      if (request !== this.request) return;
      try {
        const run = new Worker(new URL('./video-scan.worker', import.meta.url), {type: 'module'});
        worker = run;
        run.onerror = () => run.terminate();
        run.onmessage = ({data}: MessageEvent<ScanMessage>) => {
          run.terminate();
          if (worker !== run || request !== this.request || data.type !== 'preview') return;
          this.context = data.poses;
          this.previewMotion = indexedMotion(this.context, request.profile, request.factor);
          if (this.pose(mediaTime / request.factor)) refresh();
        };
        run.postMessage({...request, previewAt: mediaTime});
      } catch {
        worker?.terminate();
      }
    }, 160);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
      worker = undefined;
    };
  }

  start(data: ScanRequest): void {
    this.reset();
    this.collector = new GoalCollector(data.factor, data.profile);
    this.stats = new MatchStats(data.profile, data.training);
    if (
      typeof Worker === 'undefined' ||
      typeof VideoDecoder === 'undefined' ||
      typeof OffscreenCanvas === 'undefined'
    ) {
      this.status.set('playback');
      return;
    }
    this.request = data;
    if (typeof data.file === 'string' && globalThis.navigator?.locks) {
      this.status.set('queued');
      this.leaveQueue = queueExampleScan(() => {
        if (this.request === data && this.status() === 'queued') this.scan(data);
      });
      return;
    }
    this.scan(data);
  }

  private scan(data: ScanRequest): void {
    this.status.set('scanning');
    try {
      const worker = new Worker(new URL('./video-scan.worker', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;
      worker.onerror = () => {
        if (this.worker === worker) this.stop();
      };
      worker.onmessage = ({data: message}: MessageEvent<ScanMessage>) => {
        if (this.worker !== worker) return;
        switch (message.type) {
          case 'goal':
            this.motion = null;
            this.insert(message.goal, true);
            break;
          case 'progress':
            if (message.poses?.length) {
              // A block built at the head of the scan may have lacked future frames.
              if (this.motion && this.track.end < this.motion.through) this.motion = null;
              this.track.append(message.poses);
              for (const {action, time} of message.poses)
                if (action?.counter)
                  this.counters.push({...action.counter, time: time / data.factor});
            }
            if (message.teams) {
              this.teams.set(message.teams);
              this.stats?.resume(message.teams, message.time / data.factor);
            }
            this.progress.set(message.time);
            this.frames.set(message.frames);
            break;
          case 'done':
            this.teams.set(message.teams);
            this.frames.set(message.frames);
            this.stop();
            this.status.set('done');
            break;
          case 'unavailable':
            this.stop();
            break;
        }
      };
      worker.postMessage(data);
    } catch {
      this.stop();
    }
  }

  startLive(profile: TableProfile, origin = performance.now() / 1000): void {
    this.reset();
    this.collector = new GoalCollector(1, profile);
    this.stats = new MatchStats(profile);
    this.origin = origin;
    this.status.set('playback');
  }

  snapshot(): GameData['teams'] | null {
    if (this.status() === 'playback' && this.stats) return this.stats.snapshot();
    return this.teams() ?? this.stats?.snapshot() ?? null;
  }

  observe(result: FrameResult): void {
    // A throttled live pass must not add unconfirmed goals to a full-frame scan.
    if (this.status() !== 'playback') return;
    if (this.origin !== null) {
      if (result.time < this.origin) return;
      result = relativeFrame(result, this.origin);
      if (result.time - this.progress() > 0.2) this.progress.set(result.time);
    }
    this.stats?.add(result);
    if (result.counter) this.counters.push({...result.counter, time: result.time});
    const goal = this.collector?.push(result);
    if (goal) this.insert(goal, false);
    if (this.origin === null && (goal || result.event || result.time - this.lastSnapshot >= 2)) {
      this.teams.set(this.stats?.snapshot() ?? null);
      this.lastSnapshot = result.time;
    }
  }

  private insert(goal: GoalChapter, scanned: boolean): void {
    const all = this.goals();
    const match = all.find((g) => Math.abs(g.at - goal.at) < 0.85);
    if (match && !scanned) return;
    this.goals.set([...all.filter((g) => g !== match), goal].sort((a, b) => a.at - b.at));
  }

  /** Keep footage from breaks available to review without exporting it as a point. */
  includes(goal: GoalChapter): boolean {
    return !this.omitted().some((at) => Math.abs(at - goal.at) < 0.85);
  }

  toggleExport(goal: GoalChapter): void {
    const included = this.includes(goal);
    this.omitted.update((times) =>
      included ? [...times, goal.at] : times.filter((at) => Math.abs(at - goal.at) >= 0.85),
    );
  }

  /** Keep the decoder, tracker, replay history and accumulated results alive. */
  pause(): void {
    if (this.status() !== 'scanning' && this.status() !== 'queued') return;
    this.leaveQueue?.();
    this.leaveQueue = undefined;
    this.worker?.postMessage({control: 'pause'});
    this.status.set('paused');
  }

  resume(): void {
    if (!this.request || (this.status() !== 'paused' && this.status() !== 'queued')) return;
    this.leaveQueue?.();
    this.leaveQueue = undefined;
    if (!this.worker) this.scan(this.request);
    else {
      this.worker.postMessage({control: 'resume'});
      this.status.set('scanning');
    }
  }

  retry(): void {
    if (this.request && this.status() === 'playback') this.start(this.request);
  }

  get retryable(): boolean {
    return !!this.request;
  }

  private stop(): void {
    this.leaveQueue?.();
    this.leaveQueue = undefined;
    this.worker?.terminate();
    this.worker = null;
    this.status.set('playback');
  }

  reset(): void {
    this.stop();
    this.collector = null;
    this.request = null;
    this.context = [];
    this.previewMotion = null;
    this.track.clear();
    this.motion = null;
    this.origin = null;
    this.lastSnapshot = -Infinity;
    this.teams.set(null);
    this.stats = null;
    this.status.set('idle');
    this.goals.set([]);
    this.counters.length = 0;
    this.omitted.set([]);
    this.progress.set(0);
    this.frames.set(0);
  }
}
