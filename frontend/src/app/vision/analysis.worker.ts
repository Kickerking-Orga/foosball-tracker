/// <reference lib="webworker" />
import type {FromAnalysis, ToAnalysis} from './analysis-protocol';
import {CameraAnalyzer} from './camera-analyzer';
import {detailOf} from './detail';
import {helperNets, loadTableNet, tableNet} from './net-runtime';
import {locateTable} from './table-net';

/**
 * Runs the frame analysis off the main thread: the page sends each picture as an ImageBitmap,
 * the worker reads its pixels and answers with the analysis. The analyzer keeps its state (ball
 * track, background, figures) here between frames.
 */
let analyzer: CameraAnalyzer | null = null;
let generation = 0;
let context: OffscreenCanvasRenderingContext2D | null = null;

addEventListener('message', async ({data}: MessageEvent<ToAnalysis>) => {
  if (data.type === 'locate') {
    const net = await loadTableNet();
    const located = net && (await locateTable(net, data.frame, data.profile).catch(() => null));
    const answer: FromAnalysis = {type: 'located', located};
    return postMessage(answer);
  }
  if (data.type === 'setup') {
    generation = data.generation;
    const setup = data.setup;
    analyzer = setup
               ? new CameraAnalyzer(
        data.profile,
        setup.calibration,
        setup.width,
        setup.height,
        setup.options,
        setup.follow ? tableNet : () => null,
        (pace) => helperNets(setup.helpers, pace),
      )
               : null;
    context = setup
              ? new OffscreenCanvas(setup.width, setup.height).getContext('2d', {
        willReadFrequently: true,
      })
              : null;
    return;
  }
  const {bitmap, original} = data;
  let result = null;
  if (data.generation === generation && analyzer && context) {
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const detail = original && detailOf(original);
    result = await analyzer.process(image, data.time, data.measure, detail);
  }
  bitmap.close();
  original?.close();
  const answer: FromAnalysis = {type: 'result', generation: data.generation, result};
  postMessage(answer);
});
