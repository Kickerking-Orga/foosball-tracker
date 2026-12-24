import type {AnalyzerSetup, FromAnalysis, ToAnalysis} from '../vision/analysis-protocol';
import {analysisImageQuality} from '../vision/color';
import {COUNTER_INTERVAL} from '../vision/bead-counter';
import {CameraAnalyzer} from '../vision/camera-analyzer';
import type {FrameResult} from '../vision/frame-analyzer';
import {helperNets, loadTableNet, tableNet} from '../vision/net-runtime';
import type {TableProfile} from '../vision/table';
import {locateTable, type Located} from '../vision/table-net';

const CAN_USE_WORKER =
  typeof Worker !== 'undefined' &&
  typeof OffscreenCanvas !== 'undefined' &&
  typeof createImageBitmap !== 'undefined';

/**
 * The frame analysis of the live page. Where the browser allows it, it runs in a worker, so the
 * page stays smooth and the phone can analyse more frames per second; otherwise on the main
 * thread as before. One frame at a time: while a frame is being analysed, the next ones are
 * skipped instead of piling up.
 */
export class AnalysisClient {
  private readonly worker: Worker | null = CAN_USE_WORKER
                                           ? new Worker(new URL('../vision/analysis.worker', import.meta.url), {type: 'module'})
                                           : null;
  private generation = 0;
  private busy = false;
  /** Time of the last picture sent in its original resolution. */
  private originalAt = -Infinity;
  private quality: 'medium' | 'low' = 'low';
  private pending: ((result: FrameResult | null) => void) | null = null;
  /** Answered in this order. */
  private locating: ((located: Located | null) => void)[] = [];
  /** Without a worker. */
  private local: { analyzer: CameraAnalyzer; context: CanvasRenderingContext2D } | null = null;

  constructor(private readonly profile: TableProfile) {
    this.worker?.addEventListener('message', ({data}: MessageEvent<FromAnalysis>) => {
      if (data.type === 'located') {
        this.locating.shift()?.(data.located);
        return;
      }
      if (data.generation !== this.generation) {
        return;
      }
      this.pending?.(data.result);
      this.pending = null;
    });
  }

  /** True while a frame is being analysed. */
  get working(): boolean {
    return this.busy;
  }

  /** Starts afresh, e.g. after the calibration changed; null switches the analysis off. */
  setup(setup: AnalyzerSetup | null): void {
    this.quality = analysisImageQuality(setup?.calibration.surfaceColor);
    this.generation++;
    this.pending?.(null);
    this.pending = null;
    this.busy = false;
    if (this.worker) {
      this.post({type: 'setup', generation: this.generation, profile: this.profile, setup});
      return;
    }
    if (!setup) {
      this.local = null;
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = setup.width;
    canvas.height = setup.height;
    this.local = {
      analyzer: new CameraAnalyzer(
        this.profile,
        setup.calibration,
        setup.width,
        setup.height,
        setup.options,
        setup.follow ? tableNet : () => null,
        (pace) => helperNets(setup.helpers, pace),
      ),
      context: canvas.getContext('2d', {willReadFrequently: true})!,
    };
    this.local.context.imageSmoothingQuality = this.quality;
  }

  /**
   * Analyses the picture `source` shows now, scaled to the analysis size. Null if the previous
   * frame is still being analysed (this one is skipped) or the analysis was set up anew meanwhile.
   */
  async analyse(
    source: HTMLVideoElement,
    width: number,
    height: number,
    time: number,
    measure: boolean,
  ): Promise<FrameResult | null> {
    if (this.busy) {
      return null;
    }
    this.busy = true;
    const generation = this.generation;
    try {
      if (!this.worker) {
        const local = this.local;
        if (!local) {
          return null;
        }
        local.context.drawImage(source, 0, 0, width, height);
        return await local.analyzer.process(
          local.context.getImageData(0, 0, width, height),
          time,
          measure,
        );
      }
      const due = !!this.profile.counter && Math.abs(time - this.originalAt) >= COUNTER_INTERVAL;
      if (due) this.originalAt = time;
      const [bitmap, original] = await Promise.all([
        createImageBitmap(source, {
          resizeWidth: width,
          resizeHeight: height,
          resizeQuality: this.quality,
        }),
        due ? createImageBitmap(source) : undefined,
      ]);
      if (generation !== this.generation) {
        bitmap.close();
        original?.close();
        return null;
      }
      return await new Promise<FrameResult | null>((resolve) => {
        this.pending = resolve;
        this.post(
          {type: 'frame', generation, bitmap, original, time, measure},
          original ? [bitmap, original] : [bitmap],
        );
      });
    }
    finally {
      if (generation === this.generation) {
        this.busy = false;
      }
    }
  }

  /** Looks for the table with the local network. Null if that is not available in this browser. */
  async locate(frame: ImageData): Promise<Located | null> {
    if (this.worker)
      return new Promise((resolve) => {
        this.locating.push(resolve);
        this.post({type: 'locate', profile: this.profile, frame});
      });
    const net = await loadTableNet();
    return net && locateTable(net, frame, this.profile).catch(() => null);
  }

  dispose(): void {
    this.pending?.(null);
    for (const resolve of this.locating.splice(0)) resolve(null);
    this.worker?.terminate();
  }

  private post(message: ToAnalysis, transfer: Transferable[] = []): void {
    this.worker!.postMessage(message, transfer);
  }
}
