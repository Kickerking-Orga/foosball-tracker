/// <reference lib="webworker" />
import type {FromAnalysis, ToAnalysis} from './analysis-protocol';
import {FrameAnalyzer} from './frame-analyzer';

/**
 * Runs the frame analysis off the main thread: the page sends each picture as an ImageBitmap,
 * the worker reads its pixels and answers with the analysis. The analyzer keeps its state (ball
 * track, background, figures) here between frames.
 */
let analyzer: FrameAnalyzer | null = null;
let generation = 0;
let context: OffscreenCanvasRenderingContext2D | null = null;

addEventListener('message', ({data}: MessageEvent<ToAnalysis>) => {
  if (data.type === 'setup') {
    generation = data.generation;
    const setup = data.setup;
    analyzer = setup
               ? new FrameAnalyzer(data.profile, setup.calibration, setup.width, setup.height, setup.options)
               : null;
    context = setup
              ? new OffscreenCanvas(setup.width, setup.height).getContext('2d', {
        willReadFrequently: true,
      })
              : null;
    return;
  }
  const {bitmap} = data;
  let result = null;
  if (data.generation === generation && analyzer && context) {
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    result = analyzer.process(image, data.time, data.measure);
  }
  bitmap.close();
  const answer: FromAnalysis = {type: 'result', generation: data.generation, result};
  postMessage(answer);
});
