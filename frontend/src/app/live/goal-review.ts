import {LANE_MAX_BALL_SPEED, type FrameResult} from '../vision/frame-analyzer';
import {RAISED_TILT} from '../vision/figure-detector';
import type {Point} from '../vision/geometry';
import {findLanes, DEFAULT_LANE_OPTIONS, straightShotGaps} from '../vision/lanes';
import {findBestPositions} from '../vision/positions';
import {shotCrossing} from '../vision/shot-detector';
import {goalMouth, targetGoalX, type TableProfile} from '../vision/table';
import type {LiveSettings} from './live-storage';
import {poseAt, type GoalChapter, type Pose} from './goal-chapters';
import {LiveMotion} from './live-motion';

export function restoreRods(pose: Pose, profile: TableProfile): FrameResult['rods'] {
  return profile.rods.map((rod, i) => {
    const [first, seen, tilt] = pose.rods[i]!;
    return {
      rod,
      figures: rod.figures.map((y) => first + y - rod.figures[0]!),
      seen: rod.figures.map((_, k) => !!(seen & (1 << k))),
      tilt,
      raised: Math.abs(tilt) >= RAISED_TILT,
      raisedForward: tilt > 0,
    };
  });
}

/** Media seconds in, filtered pose out. A replay can use samples the live player skipped. */
export function replayMotion(goal: GoalChapter, profile: TableProfile, factor: number) {
  return indexedMotion(goal.poses, profile, factor, [goal]);
}

export function indexedMotion(
  poses: Pose[],
  profile: TableProfile,
  factor: number,
  goals: readonly GoalChapter[] = [],
) {
  // A playback window can span several goals. Feed the confirmed trail into the same
  // motion filter as a replay, and stop interpolation at each goal, not the next kick-off.
  const shots = new Map(goals.map((g) => [g.at, g.shot]));
  const confirmations = new Map(goals.map((g) => [g.confirmed, g.team]));
  const observations = poses
    .filter((p) => p.rods.length === profile.rods.length)
    .map((p): FrameResult => ({
      time: p.time / factor,
      outsideView: p.outsideView,
      rods: restoreRods(p, profile),
      ball: p.pin || p.covered ? null : p.ball,
      coveredBall: p.covered,
      reconstructed: p.reconstructed,
      tracked: p.ball,
      estimatedPin: p.pin,
      holding: p.holding,
      goal: confirmations.get(p.time) ?? null,
      event: shots.get(p.time) ?? null,
      speed: 0,
      lanes: null,
      positions: null,
      straightOpen: false,
      measured: null,
    }));
  const sample = LiveMotion.recorded(profile, observations);
  return (mediaTime: number) => sample(mediaTime / factor);
}

/** Use the same time-ordered observations when stepping backwards as when playing forwards. */
export function reviewFrame(
  original: FrameResult,
  goal: GoalChapter,
  factor: number,
  profile: TableProfile,
  settings: LiveSettings,
): FrameResult {
  const time = original.time * factor;
  const pose = poseAt(goal, time, factor);
  const scorer = time >= goal.confirmed - 0.001 && time <= goal.end + 0.1 ? goal.team : null;
  if (!pose || pose.rods.length !== profile.rods.length)
    return {...original, event: null, goal: scorer};
  const flight = goal.shot && pose.time >= goal.release && pose.time <= goal.at;
  return {
    ...restorePose(
      original,
      pose,
      factor,
      profile,
      settings,
      flight ? goal.shot!.speedKmh : undefined,
    ),
    event: null,
    goal: scorer,
  };
}

export function restorePose(
  original: FrameResult,
  pose: Pose,
  factor: number,
  profile: TableProfile,
  settings: LiveSettings,
  flightKmh?: number,
): FrameResult {
  const rods = restoreRods(pose, profile);
  const ball = pose.ball;
  const options = {...DEFAULT_LANE_OPTIONS, ...settings};
  const speed =
    flightKmh !== undefined ? flightKmh / 0.0036 : (pose.speed ?? (pose.pin ? 0 : original.speed));
  const controlled =
    !pose.reconstructed &&
    flightKmh === undefined &&
    speed <= LANE_MAX_BALL_SPEED &&
    (!pose.covered || pose.holding);
  const holder = pose.holding && profile.rods[pose.holding.rod];
  const lanes = ball && controlled ? findLanes(ball, rods, profile, options, holder) : null;
  const positions =
    lanes && ball && settings.bestPositions
      ? findBestPositions(ball, rods, profile, options, lanes.rod)
      : null;
  return {
    ...original,
    outsideView: pose.outsideView,
    time: pose.time / factor,
    rods,
    ball: pose.pin || pose.covered ? null : ball,
    coveredBall: pose.covered,
    reconstructed: pose.reconstructed,
    tracked: ball,
    estimatedPin: pose.pin,
    holding: pose.holding,
    speed,
    lanes,
    positions,
    straightOpen:
      !!lanes &&
      !!ball &&
      straightShotGaps(ball.x, lanes.rod, rods, profile).some(
        (g) => ball.y >= g.from && ball.y <= g.to,
      ),
  };
}

export interface Trace {
  measured: Point[][];
  inferred: Point[][];
  points: Point[];
}

/** Keep the shot distinct from the setup. Never bridge a missing segment with a measured line. */
export function shotTrace(goal: GoalChapter, profile: TableProfile, factor: number): Trace {
  const trace: Trace = {measured: [], inferred: [], points: []};
  const first = goal.shot ? goal.release : goal.at - 0.6 * factor;
  const samples = goal.poses
    .map((pose, i) => ({...pose, i}))
    .filter((p) => p.ball && p.time >= first - 0.25 * factor && p.time <= goal.at);
  const approach = samples.filter((p) => p.time < first);
  const shot = samples.filter((p) => p.time >= first);
  if (approach.length && shot.length) shot.unshift(approach.at(-1)!);
  for (let i = 0; i < shot.length; i++) {
    const current = shot[i]!,
      last = shot[i - 1];
    if (!current.pin) trace.points.push(current.ball!);
    if (!last || current.time - last.time > 0.25 * factor) continue;
    const estimate =
      current.pin ||
      current.covered ||
      last.covered ||
      last.pin ||
      current.i > last.i + 1 ||
      current.time - last.time > 0.045 * factor;
    (estimate ? trace.inferred : trace.measured).push([last.ball!, current.ball!]);
  }
  if (goal.shot) {
    const y = shotCrossing(profile, goal.shot);
    const mouth = goalMouth(profile);
    if (y !== null && y >= mouth.min && y <= mouth.max) {
      trace.inferred.push([goal.shot.to, {x: targetGoalX(profile, goal.team), y}]);
    }
  }
  return trace;
}
