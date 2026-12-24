import { signal } from '@angular/core';
import { type Calibration, isComplete } from '../vision/calibration';
import { type FrameResult, TableProjection } from '../vision/frame-analyzer';
import type { Point } from '../vision/geometry';
import { DEFAULT_LANE_OPTIONS } from '../vision/lanes';
import type { HelperChoice } from '../vision/net-runtime';
import { type TableProfile, TEAM_LABELS } from '../vision/table';
import type { AnalysisClient } from './analysis-client';
import { drawOverlay } from './overlay';
import { missingLines, NO_PLAY_YET, type PositionHint, positionHints } from './position-hints';
import type { ReplayRecorder } from './replay';

const TRAIL_LENGTH = 20;
/** The heads-up display is refreshed at this interval, not on every frame. */
const HUD_INTERVAL_MS = 100;
/** Game reports and measuring tables are refreshed at this interval (ms). */
const PANEL_INTERVAL_MS = 500;
/**
 * A still picture (paused video or camera) is analysed this many times: enough for the
 * background model to start and the ball, figures and lines to appear.
 */
const STILL_FRAME_PASSES = 8;
const USE_VIDEO_FRAME_CALLBACK =
  typeof HTMLVideoElement !== 'undefined' &&
  'requestVideoFrameCallback' in HTMLVideoElement.prototype;

export interface LoopConfig {
  /** Videos are timed by their media time and may loop; the simulator never stands still. */
  source: 'camera' | 'file' | 'photo' | 'simulator';
  width: number;
  height: number;
  calibration: Calibration | null;
  /** Recognise other cameras of the same recording. */
  follow: boolean;
  helpers: HelperChoice;
  /** No analysis while calibrating or while the simulator camera moves. */
  analyze: boolean;
  shots: boolean;
  bankShots: boolean;
  passes: boolean;
  bestPositions: boolean;
  bestPositionCount: number;
  trail: boolean;
  slowMotion: number;
  /** Video size the analysis was set up for. */
  videoWidth: number;
  videoHeight: number;
}

/** What the loop needs from the live page. */
export interface LoopHost {
  /** Whether lanes and best positions are drawn; read at every drawing. */
  lanes(): boolean;
  /** Whether markers around detected figures and the ball are drawn. */
  showDetectionCircles(): boolean;
  review(result: FrameResult): FrameResult;

  /** While the table is measured, the analysis measures the rods, too. */
  measuring(): boolean;

  /** Every analysed frame, at its stream time. */
  analysed(result: FrameResult, time: number): void;

  /** For the slower panels (game report, measuring table), every PANEL_INTERVAL_MS. */
  refreshPanels(): void;

  /** Every new video frame, analysed or not. */
  frameShown(): void;
}

/**
 * The analysis of the live picture: once per decoded video frame the picture goes to the
 * analysis (in a worker where possible), the result is drawn over the video and handed to the
 * replay and the page. Started anew whenever its configuration changes.
 */
export class AnalysisLoop {
  readonly fps = signal(0);
  // Heads-up display, refreshed at HUD_INTERVAL_MS.
  readonly goalLabel = signal<string | null>(null);
  readonly ballVisible = signal(false);
  readonly estimatedPin = signal(false);
  readonly ballKmh = signal(0);
  readonly lastShotKmh = signal<number | null>(null);
  readonly positionHints = signal<PositionHint[]>([]);
  /** Why no lines are drawn right now, shown instead of the hints. */
  readonly missingLines = signal(NO_PLAY_YET);
  /** No usable table is on air, e.g. only a part of it or the audience. */
  readonly offTable = signal(false);
  /** Result of the last analysed frame, for setting the situation up in the simulator. */
  latest: FrameResult | null = null;
  /** Re-evaluate the paused frame after decoding its preceding movement. */
  refreshStill: (() => void) | null = null;
  /** Redraw the last analysed frame after display-only overlay settings change. */
  private redrawOverlay: (() => void) | null = null;

  constructor(
    private readonly profile: TableProfile,
    private readonly analysis: AnalysisClient,
    private readonly replay: ReplayRecorder,
    private readonly host: LoopHost,
  ) {}

  redraw(): void {
    this.redrawOverlay?.();
  }

  /** Runs the analysis once per decoded video frame. Returns a stop function. */
  start(config: LoopConfig, video: HTMLVideoElement, overlay: HTMLCanvasElement): () => void {
    const { source, width, height, calibration, slowMotion } = config;
    const profile = this.profile;
    const overlayCtx = overlay.getContext('2d')!;
    const analysing = config.analyze && isComplete(calibration);
    this.analysis.setup(
      analysing
        ? {
            calibration,
            width,
            height,
            options: {
              ...DEFAULT_LANE_OPTIONS,
              shots: config.shots,
              bankShots: config.bankShots,
              passes: config.passes,
              bestPositions: config.bestPositions,
              bestPositionCount: config.bestPositionCount,
            },
            follow: config.follow,
            helpers: config.helpers,
          }
        : null,
    );
    // The analysis itself runs in a worker; drawing needs the same projection here.
    const drawing = (calibration: Calibration, id = 0) => ({
      id,
      projection: new TableProjection(profile, calibration, width, height),
      colors: { home: calibration.homeColor!, away: calibration.awayColor! },
    });
    const calibrated = analysing ? drawing(calibration) : null;
    /** For the camera the last result comes from. */
    let camera = calibrated;
    const trail: Point[] = [];
    // Frames of an earlier analysis may belong to another camera position.
    this.replay.clearBuffer();
    let frames = 0;
    let windowStart = performance.now();
    let hudAt = 0;
    let panelAt = 0;
    let lastMediaTime = -1;
    let handle = 0;
    let cancelled = false;

    const frameTime = (now: number, metadata?: VideoFrameCallbackMetadata): number => {
      if (source === 'file') {
        return (metadata?.mediaTime ?? video.currentTime) / slowMotion;
      }
      return (metadata?.captureTime ?? metadata?.expectedDisplayTime ?? now) / 1000;
    };

    let seekGeneration = 0;
    let lastTime = 0;
    let goalUntil = 0;
    let onTableAt = 0;
    let lastResult: FrameResult | null = null;
    // Only called once the frame was analysed, so projection and colours exist.
    const draw = (result: FrameResult) =>
      drawOverlay(overlayCtx, {
        result,
        projection: camera!.projection,
        profile,
        colors: camera!.colors,
        trail: config.trail ? trail : [],
        lanes: this.host.lanes(),
        showDetectionCircles: this.host.showDetectionCircles(),
      });
    this.redrawOverlay = () => {
      if (lastResult) {
        draw(lastResult);
      }
    };

    /**
     * Analyses the picture the video element shows now and draws the result. While the previous
     * frame is still being analysed, this one is skipped.
     */
    const analyse = async (now: number, time: number) => {
      if (video.seeking) return;
      const generation = seekGeneration;
      fitCanvas(overlay);
      // Right after a size change (e.g. the simulator turned the phone) frames would be distorted
      // until the analysis restarts with the new size; they must not reach the background model.
      const resized =
        video.videoWidth !== config.videoWidth || video.videoHeight !== config.videoHeight;
      if (!calibrated || resized) {
        overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
        return;
      }
      if (this.analysis.working) {
        return;
      }
      lastTime = time;
      const snapshot = this.replay.capture(video, time);
      const raw = await this.analysis.analyse(video, width, height, time, this.host.measuring());
      if (!raw || cancelled || video.seeking || generation !== seekGeneration) {
        void snapshot?.then((bitmap) => bitmap.close());
        return;
      }
      const reviewed = this.host.review(raw);
      // Nothing can be drawn without knowing where the table is.
      const result = raw.outsideView
        ? { ...raw, event: reviewed.event, goal: reviewed.goal }
        : reviewed;
      if ((result.view?.id ?? 0) !== camera!.id && !result.outsideView) {
        camera = result.view ? drawing(result.view.calibration, result.view.id) : calibrated;
        trail.length = 0;
      }
      // A cut from one camera to another takes a frame or two.
      if (!result.outsideView) onTableAt = time;
      this.offTable.set(video.paused ? !!result.outsideView : Math.abs(time - onTableAt) > 0.5);
      this.estimatedPin.set(!!result.estimatedPin || !!result.coveredBall);
      frames++;
      if (now - windowStart >= 1000) {
        this.fps.set(Math.round((frames * 1000) / (now - windowStart)));
        frames = 0;
        windowStart = now;
      }
      if (lastResult && (time < lastResult.time || time - lastResult.time > 1)) {
        trail.length = 0;
        goalUntil = 0;
        this.lastShotKmh.set(null);
      }
      if (result.goal) {
        this.goalLabel.set(TEAM_LABELS[result.goal]);
        goalUntil = time + 1.5;
      } else if (time >= goalUntil || result.ball) {
        this.goalLabel.set(null);
      }
      lastResult = result;
      this.latest = result;
      if (snapshot) {
        this.replay.add(snapshot, result);
      }

      if (result.tracked) {
        trail.push(result.tracked);
        if (trail.length > TRAIL_LENGTH) {
          trail.shift();
        }
      } else {
        trail.length = 0;
      }
      const event = result.event;
      if (event?.kind === 'shot') {
        this.lastShotKmh.set(event.speedKmh);
        this.replay.shot(event, result, camera!.projection, camera!.colors);
      }
      this.host.analysed(result, time);

      if (video.paused || now - hudAt >= HUD_INTERVAL_MS || this.ballVisible() !== !!result.ball) {
        hudAt = now;
        this.ballVisible.set(!!result.ball);
        this.ballKmh.set(result.speed * 0.0036);
        this.positionHints.set(positionHints(result));
        this.missingLines.set(missingLines(result));
      }
      if (now - panelAt >= PANEL_INTERVAL_MS) {
        panelAt = now;
        this.host.refreshPanels();
      }
      draw(result);
    };

    // Resizing the split view also changes the canvas on paused frames.
    const resize = new ResizeObserver(() => {
      fitCanvas(overlay);
      this.redraw();
    });
    resize.observe(overlay);

    const onFrame = (now: number, metadata?: VideoFrameCallbackMetadata) => {
      if (cancelled) {
        return;
      }
      schedule();
      // Without requestVideoFrameCallback we poll per animation frame and skip repeated frames.
      if (!metadata && source === 'file' && video.currentTime === lastMediaTime) {
        return;
      }
      lastMediaTime = video.currentTime;
      const time = frameTime(now, metadata);
      // A seek target can be halfway through the frame. The first still pass may
      // already be busy when the browser reports the exact presentation time.
      if (metadata && source === 'file' && video.paused && !video.seeking && time !== lastTime) {
        lastTime = time;
        this.refreshStill?.();
      }
      void analyse(now, time);
      this.host.frameShown();
    };

    const schedule = () => {
      handle = USE_VIDEO_FRAME_CALLBACK
        ? video.requestVideoFrameCallback(onFrame)
        : requestAnimationFrame(onFrame);
    };
    schedule();

    // A paused video or camera delivers no new frames, but after a setting changed or the video
    // was scrubbed its picture still has to be analysed.
    let stillAt = -1;
    let stillPasses = 0;
    let stillHandle = 0;

    // Also invalidate a pending worker reply on single-frame and short forward seeks.
    const onSeek = () => {
      seekGeneration++;
      lastTime = -Infinity;
      lastMediaTime = -1;
      stillAt = -1;
      lastResult = null;
      trail.length = 0;
      goalUntil = 0;
      this.goalLabel.set(null);
      this.lastShotKmh.set(null);
    };
    if (source === 'file') video.addEventListener('seeking', onSeek);
    // Background tabs may have no animation frames. Wake only for an actual
    // still/seek, then stop completely after the detector has warmed up.
    const scheduleStill = () => {
      clearTimeout(stillHandle);
      if (!cancelled && stillPasses < STILL_FRAME_PASSES)
        stillHandle = window.setTimeout(onStill, 20);
    };
    const onStill = () => {
      if (cancelled) {
        return;
      }

      if (source === 'simulator' || !video.paused || video.seeking) {
        return;
      }
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }
      if (video.currentTime !== stillAt) {
        stillAt = video.currentTime;
        stillPasses = 0;
      }
      if (stillPasses >= STILL_FRAME_PASSES) {
        return;
      }
      if (this.analysis.working) return scheduleStill();
      stillPasses++;
      // The frame callback may already have analysed this picture under its exact media time.
      const time = source === 'file' ? video.currentTime / slowMotion : lastTime;
      void analyse(performance.now(), Math.abs(time - lastTime) < 0.1 ? lastTime : time).finally(
        scheduleStill,
      );
    };
    const wakeStill = () => {
      stillPasses = 0;
      if (video.paused) scheduleStill();
    };
    this.refreshStill = wakeStill;
    const wakeEvents = ['loadeddata', 'seeked', 'pause', 'canplay'];
    for (const event of wakeEvents) video.addEventListener(event, wakeStill);
    wakeStill();

    return () => {
      cancelled = true;
      if (USE_VIDEO_FRAME_CALLBACK) {
        video.cancelVideoFrameCallback(handle);
      } else {
        cancelAnimationFrame(handle);
      }
      clearTimeout(stillHandle);
      for (const event of wakeEvents) video.removeEventListener(event, wakeStill);
      video.removeEventListener('seeking', onSeek);
      resize.disconnect();
      this.latest = null;
      this.ballVisible.set(false);
      this.estimatedPin.set(false);
      this.offTable.set(false);
      this.goalLabel.set(null);
      this.lastShotKmh.set(null);
      this.redrawOverlay = null;
      this.refreshStill = null;
      this.positionHints.set([]);
    };
  }
}

function fitCanvas(canvas: HTMLCanvasElement): void {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}
