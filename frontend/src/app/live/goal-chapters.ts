import { SHAFT_WINDOW, type ShaftHold } from './shaft-hold';
import { bridgeGap, fillGuesses } from './ball-gap';
import { restoreDeparture } from './departure';
import { bridgeHeldBall, PASS_BUFFER } from './held-ball';
import type { GameData } from '../core/models';
import type { Calibration } from '../vision/calibration';
import type { FrameResult } from '../vision/frame-analyzer';
import { distance, type Point } from '../vision/geometry';
import type { HelperChoice } from '../vision/net-runtime';
import type { ShotEvent } from '../vision/shot-detector';
import { TEAM_LABELS, type TableProfile, type Team } from '../vision/table';

/** Media seconds throughout this index, even for clips filmed in slow motion. */
export interface Pose {
  time: number;
  ball: Point | null;
  pin: boolean;
  covered?: boolean;
  reconstructed?: boolean;
  /** Supposed by the networks, see `fillGuesses`. */
  guess?: Point;
  interrupted?: boolean;
  outsideView?: boolean;
  speed?: number;
  holding?: FrameResult['holding'];
  /** Original observation only. The replay's interpolated positions never add actions. */
  controlRod?: number;
  action?: Pick<FrameResult, 'event' | 'goal' | 'counter'>;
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
  /** Filmed by another camera than the calibrated one. */
  view?: FrameResult['view'];
  poses: Pose[];
}

export interface ScanRequest {
  /** Training already has its footage and needs only the detected attempts. */
  statsOnly?: boolean;
  training?: boolean;
  /** Optional media time for a bounded, independent seek preview. */
  previewAt?: number;
  /** Local files or a same-origin URL from the development gallery. */
  file: File | string;
  profile: TableProfile;
  calibration: Calibration;
  /** Recognise other cameras of the same recording. */
  follow?: boolean;
  /** Networks that suppose where a hidden ball is. */
  helpers?: HelperChoice;
  width: number;
  height: number;
  factor: number;
}

export type ScanMessage =
  | { type: 'preview'; poses: Pose[] }
  | { type: 'progress'; time: number; frames: number; poses?: Pose[]; teams?: GameData['teams'] }
  | { type: 'goal'; goal: GoalChapter }
  | { type: 'done'; frames: number; teams: GameData['teams'] }
  | { type: 'unavailable' };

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
    guess: result.guess,
    outsideView: result.outsideView,
    interrupted: !!(result.outsideView || result.goal || result.event || result.departure),
    speed: result.speed,
    controlRod: result.lanes?.rod.index,
    action:
      result.event || result.goal || result.counter
        ? {event: result.event, goal: result.goal, counter: result.counter}
        : undefined,
    pin,
    holding: result.holding,
    rods: result.rods.map((r) => [
      r.figures[0] ?? r.rod.figures[0]!,
      r.seen.reduce((bits, yes, i) => bits | (Number(yes) << i), 0),
      r.tilt ?? (!r.raised ? 0 : r.raisedForward ? 1 : -1),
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

interface GoalSignature extends Pick<GoalChapter, 'at' | 'team' | 'shot'> {
  rods?: Pose['rods'];
  arrival?: { p: Point; t: number }[];
}

/** A rolling buffer of coordinates only. The video itself stays in the source file. */
export class GoalCollector {
  private poses: Pose[] = [];
  private cutSinceGoal = false;
  private readonly prior: GoalSignature[] = [];
  private shot: ShotEvent | null = null;
  private approach: number | null = null;

  constructor(
    private readonly factor: number,
    private readonly profile?: TableProfile,
    private readonly shaft?: ShaftHold,
  ) {}

  push(result: FrameResult): GoalChapter | null {
    const time = result.time * this.factor;
    if (result.outsideView) this.cutSinceGoal = true;
    const previous = this.poses.at(-1);
    if (previous && (time < previous.time || time - previous.time > this.factor)) {
      this.poses = [];
      this.prior.length = 0;
      this.cutSinceGoal = false;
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
    if (this.profile) bridgeGap(this.poses, this.factor, this.profile);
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
    const poses = fillGuesses(this.poses.filter((s) => s.time >= start - 0.1));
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
    // Retain a shot and one row of measurements per score. This also covers
    // highlight compilations after a set, without retaining chapter buffers.
    const arrival = poses
      .filter(
        (p) =>
          p.time >= at - 0.3 * this.factor &&
          p.time <= at &&
          p.ball &&
          !p.covered &&
          !p.pin &&
          !p.reconstructed,
      )
      .map((p) => ({ p: p.ball!, t: p.time }));
    const chapter = {
      at,
      team: result.goal,
      shot,
      rods: poses.find((p) => p.time === at)?.rods,
      arrival,
    };
    if (
      this.prior.some((previous) =>
        replayOf(
          previous,
          chapter,
          this.factor,
          this.profile?.ballDiameter ?? 35,
          this.cutSinceGoal && previous === this.prior.at(-1),
        ),
      )
    )
      return null;
    this.cutSinceGoal = !!result.outsideView;
    this.prior.push(chapter);
    if (this.prior.length > 48) this.prior.shift();
    return {
      team: result.goal,
      at,
      confirmed: time,
      start,
      end: time + 0.65 * this.factor,
      release,
      shot,
      view: result.view,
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

/** A televised slow-motion repeat reuses the actual decoded ball centres.
 * Similar direction or a second score for the same team is insufficient. */
export function replayOf(
  previous: GoalSignature,
  current: GoalSignature,
  factor: number,
  diameter: number,
  afterCut = false,
): boolean {
  const prior = previous.shot,
    next = current.shot;
  const dt = (current.at - previous.at) / factor;
  if (previous.team !== current.team || dt <= 0) return false;
  const sameRods =
    previous.rods?.length === 8 &&
    current.rods?.length === 8 &&
    previous.rods.every(([offset, seen], i) => {
      const row = current.rods![i]!;
      return seen && row[1] && Math.abs(offset - row[0]) < diameter * 0.15;
    });
  // An uninterrupted track can score without a distinct shot event.
  if (sameRods && dt < 15 && repeatedArrival(previous, current, diameter)) return true;
  if (!prior?.trail || !next?.trail || next.speedKmh > prior.speedKmh * 0.82) return false;
  // A later montage may repeat only part of the flight. Demand the same
  // releasing rod, at least one common measured centre, the same lane and
  // an independently observed match of all eight rod offsets at arrival.
  if (
    sameRods &&
    prior.rod &&
    prior.rod.index === next.rod?.index &&
    next.speedKmh < prior.speedKmh * 0.75 &&
    prior.trail.length >= 3 &&
    next.trail.length >= 3 &&
    next.trail.some((s) => prior.trail!.some((p) => distance(s.p, p.p) < diameter * 0.2))
  ) {
    const dx = prior.to.x - prior.from.x;
    if (
      Math.abs(dx) > 3 * diameter &&
      (next.to.x - next.from.x) * dx > 0 &&
      [next.from, next.to].every(
        (p) =>
          Math.abs(p.y - prior.from.y - ((p.x - prior.from.x) * (prior.to.y - prior.from.y)) / dx) <
          diameter * 0.4,
      )
    )
      return true;
  }
  if (dt > 15) return false;
  // Short releases may comprise two frames only. Across a broadcast
  // cut require the exact same decoded terminal blob, not a close shot.
  if (
    afterCut &&
    dt < 8 &&
    prior.rod?.index === next.rod?.index &&
    next.speedKmh < prior.speedKmh * 0.75 &&
    prior.trail.length >= 2 &&
    next.trail.length >= 2 &&
    distance(prior.to, next.to) < 0.01 &&
    distance(prior.from, prior.to) > diameter * 3
  )
    return true;
  const shared = next.trail.filter((s) =>
    prior.trail!.some((p) => distance(s.p, p.p) < diameter * 0.25),
  );
  return (
    shared.length >= 4 &&
    shared.length >= next.trail.length * 0.55 &&
    distance(shared[0]!.p, shared.at(-1)!.p) > diameter * 7
  );
}

/** Compare measurements backwards from the goal. Ignore duplicated frames
 * and require four distinct matching locations over a slower approach. */
function repeatedArrival(first: GoalSignature, repeat: GoalSignature, diameter: number): boolean {
  const a = first.arrival,
    b = repeat.arrival;
  if (!a || !b || a.length < 4 || b.length < 4) return false;
  const end = a.at(-1)!;
  if (distance(end.p, b.at(-1)!.p) > diameter * 0.12) return false;
  let previous = end.p,
    count = 1,
    limit = a.length - 1;
  for (let j = b.length - 2; j >= 0; j--) {
    const sample = b[j]!;
    if (distance(previous, sample.p) < diameter) continue;
    for (let i = limit - 1; i >= 0; i--) {
      const match = a[i]!;
      if (distance(match.p, sample.p) > diameter * 0.22) continue;
      limit = i;
      previous = match.p;
      if (
        ++count >= 4 &&
        Math.abs(end.p.x - match.p.x) > 5 * diameter &&
        repeat.at - sample.t > 1.3 * (first.at - match.t)
      )
        return true;
      break;
    }
  }
  return false;
}
