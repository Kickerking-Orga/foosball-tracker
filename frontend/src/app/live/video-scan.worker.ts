/// <reference lib="webworker" />
import {BlobSource, UrlSource, Input, MATROSKA, MP4, QTFF, VideoSampleSink, WEBM} from 'mediabunny';
import {bridgeGap, fillGuesses, gapCut} from './ball-gap';
import {restoreDeparture} from './departure';
import {bridgeHeldBall} from './held-ball';
import {ShaftHold, SHAFT_WINDOW} from './shaft-hold';
import {MatchStats} from './match-stats';
import {CameraAnalyzer} from '../vision/camera-analyzer';
import {detailOf} from '../vision/detail';
import {helperNets, loadHelperNets, loadTableNet, tableNet} from '../vision/net-runtime';
import {analysisImageQuality} from '../vision/color';
import {DEFAULT_LANE_OPTIONS} from '../vision/lanes';
import {
  framePose,
  bridgePass,
  type Pose,
  GoalCollector,
  type ScanMessage,
  type ScanRequest,
} from './goal-chapters';

const send = (message: ScanMessage) => postMessage(message);

type Control = {control: 'pause' | 'resume'};
let paused: Promise<void> | undefined;
let resume: (() => void) | undefined;

// Decode in presentation order. Playback rate, seeking and 3D rendering have no
// influence on the input frames of this separate analysis.
addEventListener('message', async ({data}: MessageEvent<ScanRequest | Control>) => {
  if ('control' in data) {
    if (data.control === 'pause') paused ??= new Promise<void>((resolve) => (resume = resolve));
    else {
      resume?.();
      resume = paused = undefined;
    }
    return;
  }
  const {file, profile, calibration, width, height, factor} = data;
  const input = new Input({
    formats: [MP4, QTFF, WEBM, MATROSKA],
    source: typeof file === 'string' ? new UrlSource(file) : new BlobSource(file),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return send({type: 'unavailable'});
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    })!;
    context.imageSmoothingQuality = analysisImageQuality(calibration.surfaceColor);
    if (data.follow) await loadTableNet();
    // Training counts attempts only and shows nothing.
    const helpers = data.statsOnly ? undefined : data.helpers;
    if (helpers) await loadHelperNets(helpers);
    const analyzer = new CameraAnalyzer(
      profile,
      calibration,
      width,
      height,
      {
        ...DEFAULT_LANE_OPTIONS,
        bestPositions: false,
        shots: false,
        bankShots: false,
        passes: false,
      },
      data.follow ? tableNet : () => null,
      () => (helpers ? helperNets(helpers, 0) : {}),
    );
    // The score counters need the original resolution, about once per second.
    const original = new OffscreenCanvas(track.displayWidth, track.displayHeight);
    const sharp = data.statsOnly ? null : original.getContext('2d');
    const shaft = new ShaftHold(profile, analyzer.camera, factor);
    const goals = new GoalCollector(factor, profile, shaft);
    const stats = new MatchStats(profile, data.training);
    let lastStats = -Infinity;
    let frames = 0,
      last = 0;
    // Warm up the same detector on real preceding frames after a seek. Keep only a small
    // window around the target for stepping, independent of the full scan and its statistics.
    const target = data.previewAt;
    const poses: Pose[] = [];
    const from = target === undefined ? undefined : Math.max(0, target - SHAFT_WINDOW * factor);
    const to = target === undefined ? undefined : target + SHAFT_WINDOW * factor;
    for await (const sample of new VideoSampleSink(track).samples(from, to)) {
      const time = sample.timestamp;
      const detailed = sharp && analyzer.wantsDetail(time / factor);
      try {
        sample.draw(context, 0, 0, width, height);
        if (detailed) sample.draw(sharp, 0, 0, original.width, original.height);
      } finally {
        sample.close();
      }
      // Release the decoded sample before waiting. Keep the drawn frame so
      // resuming continues at the next unprocessed timestamp, even mid-shot.
      while (paused) await paused;
      const result = await analyzer.process(
        context.getImageData(0, 0, width, height),
        time / factor,
        false,
        detailed ? detailOf(original) : undefined,
      );
      shaft.projection = analyzer.camera;
      if (data.statsOnly) {
        stats.add(result);
        frames++;
        if (time - last >= 1) {
          last = time;
          send({type: 'progress', time, frames});
        }
        continue;
      }
      poses.push(framePose(result, time));
      if (result.departure) restoreDeparture(poses, result.departure, factor);
      bridgePass(poses, factor, profile.ballDiameter);
      bridgeHeldBall(poses, factor, profile);
      shaft.bridge(poses);
      bridgeGap(poses, factor, profile);
      if (target !== undefined) {
        // Decode further only while the paused picture belongs to an unresolved hold.
        if (time >= target + 0.55 * factor && poses[shaft.cut(poses)]!.time > target) break;
        continue;
      }
      stats.add(result);
      const goal = goals.push(result);

      frames++;
      if (goal || time - last >= 1 || frames === 1) {
        last = time;
        const teams = goal || time - lastStats >= 3 ? stats.snapshot() : undefined;
        if (teams) lastStats = time;
        const cut = goal ? poses.length : Math.min(shaft.cut(poses), gapCut(poses, factor));
        send({type: 'progress', time, frames, teams, poses: fillGuesses(poses.splice(0, cut))});
        if (goal) send({type: 'goal', goal});
      }
    }
    if (target !== undefined)
      return send({
        type: 'preview',
        poses: fillGuesses(poses).filter(
          (p) => p.time >= target - 0.7 * factor && p.time <= target + 0.55 * factor,
        ),
      });
    if (poses.length)
      send({type: 'progress', time: poses.at(-1)!.time, frames, poses: fillGuesses(poses)});
    send(frames ? {type: 'done', frames, teams: stats.snapshot()} : {type: 'unavailable'});
  } catch (error) {
    console.warn('Hintergrundanalyse des Videos nicht verfügbar', error);
    send({type: 'unavailable'});
  } finally {
    input.dispose();
  }
});
