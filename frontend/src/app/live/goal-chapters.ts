import {SHAFT_WINDOW, type ShaftHold} from './shaft-hold';
import {restoreDeparture} from './departure';
import {bridgeHeldBall, PASS_BUFFER} from './held-ball';
import type {GameData} from '../core/models';
import type {Calibration} from '../vision/calibration';
import type {FrameResult} from '../vision/frame-analyzer';
import {distance, type Point} from '../vision/geometry';
import type {ShotEvent} from '../vision/shot-detector';
import {TEAM_LABELS, type TableProfile, type Team} from '../vision/table';

/** Media seconds throughout this index, even for clips filmed in slow motion. */
export interface Pose {
  time: number;
  ball: Point | null;
  pin: boolean;
  covered?: boolean;
  reconstructed?: boolean;
  interrupted?: boolean;
  speed?: number;
  holding?: FrameResult['holding'];
  /** First figure along each rod, visibility bits, foot direction. */
  rods: [number, number, number][];
}

export interface GoalChapter {
  team: Team;
  at: number;
  confirmed: number;
  start: number;
  end: number;
  release: number;
  shot: ShotEvent | null;
  poses: Pose[];
}

export interface ScanRequest {
  /** Optional media time for a bounded, independent seek preview. */
  previewAt?: number;
  file: File;
  profile: TableProfile;
  calibration: Calibration;
  width: number;
  height: number;
  factor: number;
}

export type ScanMessage =
  | {type: 'preview'; poses: Pose[]}
  | {type: 'progress'; time: number; frames: number; poses?: Pose[]; teams?: GameData['teams']}
  | {type: 'goal'; goal: GoalChapter}
  | {type: 'done'; frames: number; teams: GameData['teams']}
  | {type: 'unavailable'};

export function clockLabel(time: number, precise = false): string {
  const ticks = precise ? Math.round(time * 100) : Math.floor(time) * 100;
  const seconds = Math.floor(ticks / 100);
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    two(Math.floor(seconds / 60)) +
    ':' +
    two(seconds % 60) +
    (precise ? ',' + two(ticks % 100) : '')
  );
}

export function chapterText(goals: Pick<GoalChapter, 'at' | 'team'>[]): string {
  return [
    '00:00 Spielbeginn',
    ...goals.map(
      (goal, i) => clockLabel(goal.at) + ' Tor ' + (i + 1) + ' · ' + TEAM_LABELS[goal.team],
    ),
  ].join('\n');
}

export function framePose(result: FrameResult, time: number): Pose {
  const pin = !!result.estimatedPin;
  return {
    time,
    ball: result.ball ?? (pin || result.coveredBall ? result.tracked : null),
    covered: result.coveredBall,
    reconstructed: result.reconstructed,
    interrupted: !!(result.goal || result.event || result.departure),
    speed: result.speed,
    pin,
    holding: result.holding,
    rods: result.rods.map((r) => [
      r.figures[0] ?? r.rod.figures[0]!,
      r.seen.reduce((bits, yes, i) => bits | (Number(yes) << i), 0),
      !r.raised ? 0 : r.raisedForward ? 1 : -1,
    ]),
  };
}

const MAX_PASS_GAP = 0.135;

/**
 * Only repair a short occlusion bounded by two direct measurements. A partial
 * outline can still follow the old velocity after a kick. In that case include
 * the run-up estimates in the correction. Keep long deflections and held balls
 * intact. These display points never enter the scan statistics.
 */
export function bridgePass(poses: Pose[], factor: number, diameter: number): void {
  const end = poses.at(-1);
  if (!end?.ball || end.interrupted || end.pin || end.covered || end.holding) return;
  let gap = false;
  let missing = false;
  for (let i = poses.length - 2; i >= 0; i--) {
    const start = poses[i]!;
    const dt = (end.time - start.time) / factor;
    if (start.interrupted || dt <= 0 || dt > PASS_BUFFER || start.holding || start.pin) return;
    if (!start.ball) {
      missing = gap = true;
      continue;
    }
    const next = poses[i + 1]!.ball;
    if (next && distance(next, start.ball) > 2 * diameter) gap = true;
    if (start.covered) continue;
    // A continuous rim can follow the old velocity right up to a sudden
    // reacquisition. Allow that correction one more frame at 60 fps, but
    // never extend a gap without any image evidence.
    if (
      !gap ||
      (missing && dt > MAX_PASS_GAP) ||
      distance(start.ball, end.ball) > diameter + dt * 2400
    )
      return;
    for (let j = i + 1; j < poses.length - 1; j++) {
      const pose = poses[j]!;
      const t = (pose.time - start.time) / (end.time - start.time);
      pose.ball = {
        x: start.ball.x + (end.ball.x - start.ball.x) * t,
        y: start.ball.y + (end.ball.y - start.ball.y) * t,
      };
      pose.covered = true;
    }
    return;
  }
}

/** A rolling buffer of coordinates only. The video itself stays in the source file. */
export class GoalCollector {
  private poses: Pose[] = [];
  private shot: ShotEvent | null = null;
  private approach: number | null = null;

  constructor(
    private readonly factor: number,
    private readonly profile?: TableProfile,
    private readonly shaft?: ShaftHold,
  ) {}

  push(result: FrameResult): GoalChapter | null {
    const time = result.time * this.factor;
    const previous = this.poses.at(-1);
    if (previous && (time < previous.time || time - previous.time > this.factor)) {
      this.poses = [];
      this.shot = null;
      this.approach = null;
    } else if (time === previous?.time) return null;
    this.poses.push(framePose(result, time));
    if (result.departure) restoreDeparture(this.poses, result.departure, this.factor);
    if (this.profile) {
      bridgePass(this.poses, this.factor, this.profile.ballDiameter);
      bridgeHeldBall(this.poses, this.factor, this.profile);
    }
    this.shaft?.bridge(this.poses);
    const window = this.shaft ? SHAFT_WINDOW : 6;
    while (this.poses[0]!.time < time - window * this.factor) this.poses.shift();
    if (result.event?.kind === 'shot') {
      this.shot = result.event;
      if (this.shot.trail?.length || this.approach === null) this.approach = time;
    }
    if (result.ball) this.approach = time;
    if (!result.goal) return null;

    const shot =
      this.shot?.rod?.team === result.goal && result.time - this.shot.time < 1.5 ? this.shot : null;
    const at = this.approach !== null && time - this.approach < this.factor ? this.approach : time;
    const release = shot ? shot.time * this.factor : at;
    const start = Math.max(0, release - 4 * this.factor);
    const poses = this.poses.filter((s) => s.time >= start - 0.1);
    // Motion streaks are reliable only once the entire path has been confirmed.
    // Backfill the measured samples, never a made-up straight path across gaps.
    if (shot?.trail?.length) {
      // The setup estimate can lag the release. Clear it during a confirmed flight.
      for (const pose of poses) {
        if ((pose.pin || pose.covered) && pose.time >= release) {
          pose.ball = null;
          pose.holding = undefined;
          pose.pin = false;
          pose.covered = false;
          pose.reconstructed = false;
        }
      }
    }
    for (const sample of shot?.trail ?? []) {
      const pose = poses.find((p) => Math.abs(p.time - sample.t * this.factor) < 0.0001);
      if (pose) {
        pose.holding = undefined;
        pose.ball = sample.p;
        pose.pin = false;
        pose.covered = false;
        pose.reconstructed = false;
      }
    }
    this.shot = null;
    this.approach = null;
    this.poses = [];
    return {
      team: result.goal,
      at,
      confirmed: time,
      start,
      end: time + 0.65 * this.factor,
      release,
      shot,
      poses,
    };
  }
}

/** A video displays each frame until the next timestamp. Allow for browser
 * rounding to microseconds, but never select the next picture during a seek. */
export function poseAt(
  goal: Pick<GoalChapter, 'poses'>,
  time: number,
  factor: number,
): Pose | null {
  const list = goal.poses;
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.time <= time + 0.00001) lo = mid + 1;
    else hi = mid;
  }
  const pose = list[lo - 1];
  return pose && Math.abs(pose.time - time) < 0.05 * factor ? pose : null;
}
