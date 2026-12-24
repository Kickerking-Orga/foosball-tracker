import type {Calibration} from './calibration';
import type {FrameResult} from './frame-analyzer';
import type {LaneOptions} from './lanes';
import type {TableProfile} from './table';
import type {Located} from './table-net';

/** What the frame analysis needs to be set up; null switches it off. */
export interface AnalyzerSetup {
  calibration: Calibration;
  width: number;
  height: number;
  options: LaneOptions;
  /** Recognise other cameras of the same recording. Otherwise every picture is from this one. */
  follow: boolean;
}

/** Messages to the analysis worker. `generation` tells results of an older setup apart. */
export type ToAnalysis =
  | { type: 'setup'; generation: number; profile: TableProfile; setup: AnalyzerSetup | null }
  | {
      type: 'frame';
      generation: number;
      bitmap: ImageBitmap;
      /** Now and then the same picture in its original resolution, for the score counters. */
      original?: ImageBitmap;
      time: number;
      measure: boolean;
    }
  | { type: 'locate'; profile: TableProfile; frame: ImageData };

export type FromAnalysis =
  | {
      type: 'result';
      generation: number;
      /** Null if the frame belonged to an older setup or the analysis is switched off. */
      result: FrameResult | null;
    }
  /** Null if the table network is not available. */
  | {type: 'located'; located: Located | null};
