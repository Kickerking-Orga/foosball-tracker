import type {FrameResult} from '../vision/frame-analyzer';
import {RAISED_TILT} from '../vision/figure-detector';
import {distance, type Point} from '../vision/geometry';
import type {BallSample} from '../vision/shot-style';
import {goalMouth, type Rod, type TableProfile} from '../vision/table';
import {tilt} from './simulator-camera';
import {observedTilt, situationFrom, type Situation} from './situation';

const MAX_GAP = 0.4;
const MIN_DELAY = 0.055;
const MAX_INTERVAL_DELAY = 0.12;
/** Let the renderer drain the longest presentation buffer when analysis stops. */
export const LIVE_MOTION_MAX_DELAY = 0.18;
const TURN_CONFIRM = 0.08;
/** Recorded turns are compared with the frames up to this many seconds before and after. */
const TURN_WINDOW = 0.06;
/** Smaller changes of the angle are mostly noise and get smoothed (quarter-turns). */
const SLIGHT_TURN = 0.08;
/** Turning on by 25° to 125° from frame to frame, twice in the same direction, is a fast spin. */
const SPIN_MIN = 0.28;
const SPIN_MAX = 1.4;
const QUARTER_TURN = 0.09;
const MAX_ROD_SPEED = 2200; // mm/s
const MAX_BALL_SPEED = 20000; // mm/s, same limit as the tracker
const MAX_OCCLUSION = 0.065;
/** A ball that disappears rolls on for this long (s). Later a guess is worse than none. */
const MAX_ROLL = 0.3;
/** Time constant of the way to a newly supposed place (s). */
const GUESS_GLIDE = 0.06;
const ROLL_FRICTION = 900; // mm/s²
const WALL_RESTITUTION = 0.6;

interface Keyframe {
  time: number;
  displayAt: number;
  pose: Situation;
  goal: boolean;
  flight?: boolean;
  /** The ball was not seen, see `rollOn` and `FrameResult.guess`. The next observation replaces its position. */
  guess?: boolean;
  outsideView?: boolean;
}

interface RodState {
  position: number;
  jump?: {target: number; since: number};
  turn: number;
  pendingTurn?: {target: number; since: number; step: number};
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** The same angle as `to`, a full turn away if that is the shorter way from `from` (quarter-turns). */
const nearest = (to: number, from: number) => to + 4 * Math.round((from - to) / 4);
const between = (a: Point, b: Point, t: number): Point => ({
  x: mix(a.x, b.x, t),
  y: mix(a.y, b.y, t),
});

/**
 * Presentation filter for the 3D mirror only. Input and output clocks are in frame.time
 * seconds (media time divided by the slow-motion factor, or the camera capture clock).
 * update() supplies the undelayed pose for a still or paused picture. During playback,
 * call sample() on animation frames with the advancing stream clock. A short buffer
 * (55–120 ms, about one analysis interval) lets us interpolate actual observations.
 * During a pin we gradually reserve up to 180 ms to recover a blurred release once
 * the detector confirms the flight. Never extrapolate beyond the last pose, except for a ball
 * that has just gone out of sight, see `rollOn`.
 * Reset on source/calibration changes and explicit seeks, including short forward seeks.
 */
export class LiveMotion {
  private readonly frames: Keyframe[] = [];
  private rods: RodState[] = [];
  private delay = MIN_DELAY;
  private lastPin = -Infinity;
  private suspended = false;

  constructor(
    private readonly profile: TableProfile,
    private readonly live = true,
  ) {}

  reset(): void {
    this.frames.length = 0;
    this.rods = [];
    this.delay = MIN_DELAY;
    this.lastPin = -Infinity;
    this.suspended = false;
  }

  update(frame: FrameResult): Situation {
    const {time} = frame;
    // A broadcast cut isn't a new observation. Keep the final measured
    // pose unchanged until the first frame back on the playing surface.
    if (frame.outsideView) {
      this.suspended = true;
      return this.frames.at(-1)?.pose ?? situationFrom(frame, this.profile, 'live');
    }
    if (this.suspended) this.reset();
    const last = this.frames.at(-1);
    const dt = last ? time - last.time : 0;
    const pose = situationFrom(frame, this.profile, 'live');
    let guess = !!pose.ball && pose.ball === frame.guess;
    if (!last || dt < 0 || dt > MAX_GAP) {
      this.reset();
      this.rods = pose.offsets.map((position, i) => ({
        position,
        turn: i === pose.heldRod ? 0 : pose.tilts![i]!,
      }));
    } else if (dt === 0) {
      // The still-frame passes can acquire the ball. They are not independent votes for a turn.
      if (!last.flight || frame.goal) last.pose = this.updateStill(last.pose, pose);
      last.goal = !!frame.goal;
      if (frame.event?.trail) this.restoreFlight(frame.event.trail);
      return last.pose;
    } else {
      // Never schedule a newer frame before an older one when the frame rate recovers.
      const desired = Math.min(MAX_INTERVAL_DELAY, Math.max(MIN_DELAY, dt * 1.15));
      if (frame.estimatedPin || pose.heldRod !== undefined) {
        this.lastPin = time;
        this.delay = Math.min(LIVE_MOTION_MAX_DELAY, Math.max(desired, this.delay + 0.25 * dt));
      } else if (time - this.lastPin > LIVE_MOTION_MAX_DELAY || desired > this.delay) {
        this.delay = Math.max(
          this.delay - 0.25 * dt,
          mix(this.delay, desired, this.frames.length === 1 ? 1 : 0.3),
        );
      }

      this.profile.rods.forEach((rod, i) => {
        if (i === pose.heldRod) {
          // Keep the observed foot and ball in contact. Debouncing as an ordinary
          // raised rod would hide the setup, and filtering them separately makes them slip.
          const prev = last.pose;
          if (
            i === prev.heldRod &&
            prev.ball &&
            pose.ball &&
            distance(prev.ball, pose.ball) < this.profile.ballDiameter / 3
          ) {
            const t = 1 - Math.exp(-dt / 0.024);
            pose.ball = between(prev.ball, pose.ball, t);
            pose.offsets[i] = mix(prev.offsets[i]!, pose.offsets[i]!, t);
            pose.tilts![i] = mix(prev.tilts![i]!, pose.tilts![i]!, t);
          }
          this.rods[i] = {position: pose.offsets[i]!, turn: 0};
          return;
        }
        const state = this.rods[i]!;
        const seen =
          frame.rods.find((o) => o.rod.index === rod.index)?.seen.filter(Boolean).length ?? 0;
        const previous = last.pose.offsets[i]!;
        // A hidden goalie can still be located by both rubber stops. Other unseen rods
        // carry a remembered or default value, not evidence for a new position.
        const observed = seen > 0 || (rod.role === 'goalie' && pose.offsets[i] !== 0);
        pose.offsets[i] = observed
          ? this.slide(rod, state, pose.offsets[i]!, previous, seen, time, dt)
          : previous;
        if (!observed) state.jump = undefined;
        const target = seen ? nearest(pose.tilts![i]!, state.turn) : state.turn;
        const change = target - state.turn;
        let pace = 0;
        if (Math.abs(change) < 0.28) {
          // A moving foot passes through a series of different angles.
          // Debounce sudden reversals but accept small continuous turns.
          const part = Math.abs(change) < SLIGHT_TURN ? 1 - Math.exp(-dt / 0.06) : 1;
          state.turn = nearest(state.turn + part * change, 0);
          state.pendingTurn = undefined;
        } else {
          const pending = state.pendingTurn;
          const step = pending ? nearest(target, pending.target) - pending.target : change;
          if (pending && Math.abs(step) > 0.25 && Math.sign(step) === Math.sign(pending.step)) {
            // Turning on in the same direction is a fast spin, not a misreading.
            pace = step;
            state.turn = nearest(target, 0);
            state.pendingTurn = {target, since: time, step};
          } else if (!pending || Math.abs(step) > 0.25) {
            state.pendingTurn = {target, since: time, step};
          } else if (time - pending.since + Math.min(dt, 0.05) >= TURN_CONFIRM) {
            state.turn = nearest(target, 0);
            state.pendingTurn = undefined;
          }
        }
        pose.raised[i] = Math.abs(state.turn) >= RAISED_TILT;
        pose.raisedForward![i] = pose.raised[i] && Math.sign(state.turn) === tilt(rod, true, true);
        const angle = last.pose.tilts![i]!;
        let left = nearest(state.turn, angle) - angle;
        // The shorter way to the new angle can lead against the spin.
        if (left * pace < 0) left += 4 * Math.sign(pace);
        const limit = Math.max(Math.abs(pace), dt / QUARTER_TURN);
        pose.tilts![i] = nearest(angle + Math.sign(left) * Math.min(Math.abs(left), limit), 0);
      });
      if (guess) {
        // The supposed place jumps from one figure to the next. Let the ball glide there.
        const {ball} = last.pose;
        if (ball) pose.ball = between(ball, pose.ball!, 1 - Math.exp(-dt / GUESS_GLIDE));
      } else if (this.live && !pose.ball && !frame.goal) guess = this.rollOn(pose, time);
      else if (!frame.event?.trail?.length) this.filterBall(pose, last, time, dt);
    }
    this.frames.push({time, displayAt: time + this.delay, pose, goal: !!frame.goal, guess});
    while (this.frames.length > 2 && this.frames[1]!.time < time - MAX_GAP) this.frames.shift();
    if (frame.event?.trail) this.restoreFlight(frame.event.trail);
    else if (frame.departure && frame.tracked)
      this.restoreFlight([frame.departure, {t: time, p: frame.tracked}]);
    return this.frames.at(-1)!.pose;
  }

  /** A paused pass can acquire a covered ball without another independent rod observation. */
  private updateStill(previous: Situation, pose: Situation): Situation {
    const i = pose.heldRod;
    const next = {...previous, ball: pose.ball, estimated: pose.estimated, heldRod: i};
    if (i === undefined && previous.heldRod === undefined) return next;
    next.tilts = previous.tilts!.slice();
    if (previous.heldRod !== undefined) next.tilts[previous.heldRod] = 0;
    if (i !== undefined) {
      next.tilts[i] = pose.tilts![i]!;
      next.raised = previous.raised.slice();
      next.raisedForward = previous.raisedForward!.slice();
      next.offsets = previous.offsets.slice();
      next.raised[i] = next.raisedForward[i] = false;
      next.offsets[i] = pose.offsets[i]!;
      this.rods[i] = {position: next.offsets[i], turn: 0};
    }
    return next;
  }

  sample(time: number): Situation | null {
    if (!this.frames.length) return null;
    if (this.suspended) return this.frames.at(-1)!.pose;
    const i = this.frames.findIndex((frame) => frame.displayAt > time);
    if (i < 0) return this.frames.at(-1)!.pose;
    if (i === 0) return this.frames[0]!.pose;
    const a = this.frames[i - 1]!,
      b = this.frames[i]!;
    // After a slow frame, animate from the held pose when its successor arrives.
    const start = Math.max(a.displayAt, b.time);
    if (time <= start) return a.pose;
    return LiveMotion.interpolate(a, b, (time - start) / (b.displayAt - start));
  }

  /** For a recorded chapter we already have the future frames. Apply the same
   * filters once, then present on the video clock without the live delay. */
  static recorded(
    profile: TableProfile,
    observations: FrameResult[],
  ): (time: number) => Situation | null {
    const first = observations.findIndex((o) => !o.outsideView);
    if (first === -1) return () => null;
    if (first > 0) observations = observations.slice(first);
    const filter = new LiveMotion(profile, false);
    const frames = observations.map((observation) => {
      filter.update(observation);
      // Keep references so later observations can complete short gaps in the shot.
      const last = filter.frames.at(-1)!;
      return observation.outsideView ? {...last, time: observation.time, outsideView: true} : last;
    });
    for (const rod of profile.rods) LiveMotion.alignTurns(rod, observations, frames);
    return (time) => {
      if (!frames.length || time < frames[0]!.time || time > frames.at(-1)!.time) return null;
      let i = 0,
        end = frames.length - 1;
      while (i < end) {
        const mid = (i + end) >> 1;
        if (frames[mid]!.time < time) i = mid + 1;
        else end = mid;
      }
      const b = frames[i]!;
      if (i === 0 || time === b.time) return b.pose;
      const a = frames[i - 1]!;
      if (a.outsideView || b.outsideView) return a.pose;
      if (b.time - a.time > 0.1) return null;
      return LiveMotion.interpolate(a, b, (time - a.time) / (b.time - a.time));
    };
  }

  /** Recorded frames have neighbours on both sides. A causal debounce would
   * delay every turn and erase short lifts, including lifts over a pin. */
  private static alignTurns(rod: Rod, observations: FrameResult[], frames: Keyframe[]) {
    const k = rod.index;
    const raw = observations.map((observation, i) => {
      const row = observation.rods[k];
      if (
        observation.outsideView ||
        !row ||
        row.rod.index !== k ||
        frames[i]!.flight ||
        row.seen.filter(Boolean).length * 2 < rod.figures.length
      )
        return null;
      return observedTilt(row);
    });
    if (!raw.some(Boolean)) return;
    // A blurred rod can be missing for a single frame in the middle of a turn.
    raw.forEach((value, i) => {
      const [before, after] = [raw[i - 1], raw[i + 1]];
      if (value !== null || before == null || after == null) return;
      if (observations[i]!.outsideView || frames[i]!.flight) return;
      if (frames[i + 1]!.time - frames[i - 1]!.time > TURN_WINDOW) return;
      raw[i] = nearest((before + nearest(after, before)) / 2, 0);
    });
    const neighbour = (i: number, j: number) => {
      const dt = frames[j] && Math.abs(frames[i]!.time - frames[j]!.time);
      return dt && dt <= TURN_WINDOW ? raw[j] : null;
    };
    const angles = raw.map((value, i) => {
      if (value === null) return null;
      const {pose} = frames[i]!;
      const held = pose.heldRod === k;
      // Preserve measured contact. A confirmed lift can overrule an
      // inferred pin or hold without changing the ball track itself.
      if (held && !observations[i]!.estimatedPin && !observations[i]!.reconstructed) return null;
      const nearby = [value];
      for (const step of [-1, 1]) {
        for (let j = i + step, v = neighbour(i, j); v != null; j += step, v = neighbour(i, j))
          nearby.push(nearest(v, value));
      }
      if (nearby.length === 1) return held ? pose.tilts![k]! : null;
      // A turn from the frame before or after, bridging one frame that stands still.
      const step = (side: number) => {
        for (const j of [i + side, i + 2 * side]) {
          const v = neighbour(i, j);
          const turn = v == null ? 0 : side * (nearest(v, value) - value);
          if (Math.abs(turn) > SPIN_MIN) return Math.abs(turn) < SPIN_MAX ? turn : 0;
        }
        return 0;
      };
      if (step(-1) * step(1) > 0) return value;
      // The median drops short misreadings but keeps the pace of a genuine turn. On a circle
      // it is the angle closest to all others.
      const spread = nearby.map((a) =>
        nearby.reduce((sum, b) => sum + Math.abs(nearest(b, a) - a), 0),
      );
      const least = Math.min(...spread) + 1e-9;
      const angle = nearby
        .filter((_, j) => spread[j]! <= least)
        .reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));
      // A slightly tilted foot still touches the ball.
      return held && Math.abs(angle) < RAISED_TILT ? pose.tilts![k]! : angle;
    });
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i]!,
        pose = frame.pose,
        angle = angles[i];
      if (angle == null) continue;
      // Centre the animation on the observed turn using source time. Do not
      // average across a cut, missing rod or shot boundary.
      let total = angle,
        weight = 1;
      for (const step of [-1, 1]) {
        let turned = angle;
        for (let j = i + step; angles[j] != null; j += step) {
          const w = 1 - Math.abs(frames[j]!.time - frame.time) / TURN_WINDOW;
          if (w <= 0) break;
          // From frame to frame, so a spin keeps counting beyond half a turn.
          turned = nearest(angles[j]!, turned);
          total += turned * w;
          weight += w;
        }
      }
      const blended = nearest(total / weight, 0);
      if (pose.heldRod === k) {
        if (Math.abs(blended - pose.tilts![k]!) < 0.1) continue;
        pose.heldRod = undefined;
      }
      pose.tilts![k] = blended;
      pose.raised[k] = Math.abs(blended) >= RAISED_TILT;
      pose.raisedForward![k] = pose.raised[k] && Math.sign(blended) === tilt(rod, true, true);
    }
  }

  private static interpolate(a: Keyframe, b: Keyframe, t: number): Situation {
    const ball = a.pose.ball && b.pose.ball ? between(a.pose.ball, b.pose.ball, t) : a.pose.ball;
    return {
      ...(t < 0.5 ? a.pose : b.pose),
      offsets: a.pose.offsets.map((v, k) => mix(v, b.pose.offsets[k]!, t)),
      tilts: a.pose.tilts!.map((v, k) => mix(v, nearest(b.pose.tilts![k]!, v), t)),
      ball,
    };
  }

  /** Confirmed streaks replace stale pin estimates, including the final frame of the shot. */
  private restoreFlight(trail: readonly BallSample[]): void {
    if (trail.length < 2) return;
    let k = trail.length - 1;
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const frame = this.frames[i]!;
      if (frame.goal || frame.time < trail[0]!.t) break;
      if (frame.time > trail.at(-1)!.t) continue;
      while (k > 1 && trail[k - 1]!.t >= frame.time) k--;
      const a = trail[k - 1]!,
        b = trail[k]!;
      const gap = b.t - a.t;
      let ball: Point | null = null;
      if (frame.time === a.t) ball = a.p;
      else if (frame.time === b.t) ball = b.p;
      else if (gap <= MAX_OCCLUSION) ball = between(a.p, b.p, (frame.time - a.t) / gap);
      const held = frame.pose.heldRod;
      frame.pose = {...frame.pose, ball, estimated: false, heldRod: undefined};
      if (held !== undefined) {
        frame.pose.tilts = frame.pose.tilts!.slice();
        // Keep contact at the instant of release, then return the foot upright.
        const release = Math.max(0, 1 - (frame.time - trail[0]!.t) / QUARTER_TURN);
        frame.pose.tilts[held] = frame.pose.tilts[held]! * release;
      }
      frame.flight = true;
      frame.guess = false;
    }
  }

  private slide(
    rod: Rod,
    state: RodState,
    target: number,
    previous: number,
    seen: number,
    time: number,
    dt: number,
  ): number {
    const change = Math.abs(target - state.position);
    // When just one player is hidden, the best colour match can slip by exactly one
    // figure spacing. Require longer confirmation for that ambiguity than for a fast pull.
    const spacing = rod.figures.length > 1 ? rod.figures[1]! - rod.figures[0]! : Infinity;
    const slipped = dt <= 0.1 && Math.abs(change - spacing) < spacing * 0.2;
    if (slipped || change > MAX_ROD_SPEED * dt + 8) {
      if (!state.jump || Math.abs(target - state.jump.target) > Math.max(35, MAX_ROD_SPEED * dt)) {
        state.jump = {target, since: time};
        return previous;
      }
      const confirm = slipped ? (seen < rod.figures.length ? 0.5 : 0.12) : 0.04;
      if (time - state.jump.since < confirm) return previous;
    }
    state.jump = undefined;
    state.position = target;
    const delta = target - previous;
    if (Math.abs(delta) <= 3) return previous;
    const tau = Math.abs(delta) > 15 ? 0.018 : 0.06;
    const step = Math.min(MAX_ROD_SPEED * dt, Math.abs(delta) * (1 - Math.exp(-dt / tau)));
    return previous + Math.sign(delta) * step;
  }

  /**
   * A camera has no later picture that shows where a hidden ball went. Let it roll on in its last
   * direction for a moment, slowed down by friction and thrown back by the walls.
   */
  private rollOn(pose: Situation, time: number): boolean {
    const seen = this.frames.filter((f) => f.pose.ball && !f.guess).slice(-4);
    const last = seen.at(-1);
    if (!last || time - last.time > MAX_ROLL) return false;
    if (this.frames.some((f) => f.goal && f.time >= last.time)) return false;
    const [from, to] = [seen[0]!.pose.ball!, last.pose.ball!];
    const span = last.time - seen[0]!.time;
    const speed = span && last.pose.heldRod === undefined ? distance(from, to) / span : 0;
    const rolling = Math.min(time - last.time, speed / ROLL_FRICTION);
    const way = speed ? (rolling - (ROLL_FRICTION * rolling ** 2) / (2 * speed)) / span : 0;
    const {length, width, ballDiameter} = this.profile;
    const rebound = (value: number, size: number) => {
      const [min, max] = [ballDiameter / 2, size - ballDiameter / 2];
      if (value < min) value = min + (min - value) * WALL_RESTITUTION;
      if (value > max) value = max - (value - max) * WALL_RESTITUTION;
      return Math.max(min, Math.min(max, value));
    };
    const x = to.x + (to.x - from.x) * way;
    const y = rebound(to.y + (to.y - from.y) * way, width);
    const mouth = goalMouth(this.profile);
    // On its way into the goal. The detector decides whether it scored.
    if ((x < 0 || x > length) && y > mouth.min && y < mouth.max) return false;
    pose.ball = {x: rebound(x, length), y};
    pose.estimated = true;
    return true;
  }

  private filterBall(pose: Situation, last: Keyframe, time: number, dt: number): void {
    const ball = pose.ball;
    if (!ball) return;
    const diameter = this.profile.ballDiameter;
    const previous = last.guess ? null : last.pose.ball;
    if (previous) {
      if (pose.heldRod !== undefined) return; // Filtered together with the foot.
      const travel = distance(previous, ball);
      if (travel > MAX_BALL_SPEED * dt + diameter) {
        pose.ball = null;
        return;
      }
      const before = this.frames.at(-2)?.guess ? null : this.frames.at(-2)?.pose.ball;
      // An isolated excursion and immediate return inside the display buffer.
      const nearWall =
        Math.min(
          previous.x,
          previous.y,
          this.profile.length - previous.x,
          this.profile.width - previous.y,
        ) <
        diameter * 1.5;
      if (
        !last.flight &&
        last.pose.heldRod === undefined &&
        before &&
        !nearWall &&
        travel > diameter * 2 &&
        distance(before, ball) < diameter
      ) {
        last.pose = {...last.pose, ball: between(before, ball, 0.5)};
        return;
      }
      // Smooth resting noise, but leave shots and fast changes of direction at full speed.
      if (travel <= 1.5) pose.ball = previous;
      else if (travel < diameter / 3)
        pose.ball = between(previous, ball, 1 - Math.exp(-dt / 0.024));
      return;
    }
    // Repair only short, bounded gaps between two observations, never a lost track or goal.
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const start = this.frames[i]!;
      const gap = time - start.time;
      if (gap > QUARTER_TURN || start.goal || start.flight) return;
      if (!start.pose.ball || start.guess) continue;
      // The toe can obscure the ball when catching or releasing it. Only
      // extend the window for a confirmed contact within one ball radius.
      const held = pose.heldRod ?? start.pose.heldRod;
      if (gap > MAX_OCCLUSION && held === undefined) return;
      const travel = distance(start.pose.ball, ball);
      if (travel > (gap > MAX_OCCLUSION ? diameter / 2 : diameter + gap * 3000)) return;
      for (const missing of this.frames.slice(i + 1)) {
        const t = (missing.time - start.time) / gap;
        missing.pose = {
          ...missing.pose,
          ball: between(start.pose.ball, ball, t),
          estimated: false,
        };
        missing.guess = false;
        if (held !== undefined) {
          missing.pose.tilts = missing.pose.tilts!.slice();
          missing.pose.tilts[held] = mix(start.pose.tilts![held]!, pose.tilts![held]!, t);
        }
      }
      return;
    }
  }
}
