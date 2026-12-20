import type {FrameResult} from './frame-analyzer';
import type {RodRole, Team} from './table';

/** A continuous hold bounded by direct observations, in stream seconds. */
export interface Possession {
  from: number;
  until: number;
  role: RodRole;
  /** A visible holding rod after the last measured ball. Review hint only. */
  pinUntil?: number;
}

const MIN_HOLD = 0.13;
const MAX_TOUCH_GAP = 0.18;
const MAX_LOST = 0.6;
const MAX_FRAME_GAP = 0.35;

/**
 * Count a hold only after several measurements, never from a stationary
 * prediction. Short occlusions can connect two contacts on the same rod.
 * A loose ball ends a hold but is not evidence that the opponent has it.
 */
export class PossessionLog {
  private intervals: Possession[] = [];
  private breaks: number[] = [];
  private cuts: number[] = [];
  private hardCut = true;
  private current?: Possession;
  private samples = 0;
  private lastFrame = -Infinity;
  private lastBall = -Infinity;
  private interrupted = true;

  constructor(
    private readonly team: Team,
    private readonly maxSpeed: number,
    private readonly reach: number,
  ) {}

  /** Returns true on the first frame of an interruption. */
  add(frame: FrameResult): boolean {
    const {time, ball, goal, outsideView, speed} = frame;
    if (time <= this.lastFrame) return false;
    const measured = !!ball && !frame.reconstructed && !frame.estimatedPin && !frame.coveredBall;
    const hard = !!goal || !!outsideView || time - this.lastFrame > MAX_FRAME_GAP;
    const cut = !this.interrupted && (hard || time - this.lastBall > MAX_LOST);
    this.lastFrame = time;
    if (hard && !this.hardCut) {
      this.cuts.push(time);
      this.hardCut = true;
      this.current = undefined;
    }
    if (cut) {
      this.breaks.push(time);
      this.interrupted = true;
    }
    if (outsideView || goal) return cut;

    const current = this.current;
    if (!measured) {
      // A pin can suggest where to review a measured catch. It never
      // extends "until", establishes a new catch or bridges a camera cut.
      if (
        current &&
        current === this.intervals.at(-1) &&
        frame.estimatedPin &&
        !frame.reconstructed &&
        frame.holding &&
        time - (current.pinUntil ?? current.until) <= MAX_TOUCH_GAP
      ) {
        const obs = frame.rods.find((o) => o.rod.index === frame.holding!.rod);
        if (obs?.rod.team === this.team && obs.rod.role === current.role && obs.seen.some(Boolean))
          current.pinUntil = time;
      }
      return cut;
    }
    this.hardCut = false;
    this.interrupted = false;
    this.lastBall = time;
    const rod = frame.lanes?.rod;
    if (
      !rod ||
      rod.team !== this.team ||
      Math.abs(ball.x - rod.x) > this.reach ||
      speed >= this.maxSpeed
    ) {
      this.current = undefined;
      return cut;
    }
    if (!current || current.role !== rod.role || time - current.until > MAX_TOUCH_GAP) {
      this.current = {from: time, until: time, role: rod.role};
      this.samples = 1;
    } else {
      current.until = time;
      delete current.pinUntil;
      this.samples++;
      if (this.samples >= 3 && time - current.from >= MIN_HOLD && this.intervals.at(-1) !== current)
        this.intervals.push(current);
    }
    return cut;
  }

  snapshot() {
    // Only the most recent hold can still grow as the scan progresses.
    const possessions = this.intervals.slice();
    if (possessions.length) possessions[possessions.length - 1] = {...possessions.at(-1)!};
    return {possessions, breaks: this.breaks.slice(), cuts: this.cuts.slice()};
  }
}
