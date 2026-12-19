import type {Calibration} from './calibration';
import type {FrameResult} from './frame-analyzer';
import type {LaneOptions} from './lanes';
import type {TableProfile} from './table';

/** What the frame analysis needs to be set up; null switches it off. */
export interface AnalyzerSetup {
  calibration: Calibration;
  width: number;
  height: number;
  options: LaneOptions;
}

/** Messages to the analysis worker. `generation` tells results of an older setup apart. */
export type ToAnalysis =
  | { type: 'setup'; generation: number; profile: TableProfile; setup: AnalyzerSetup | null }
  | { type: 'frame'; generation: number; bitmap: ImageBitmap; time: number; measure: boolean };

export interface FromAnalysis {
  type: 'result';
  generation: number;
  /** Null if the frame belonged to an older setup or the analysis is switched off. */
  result: FrameResult | null;
}
