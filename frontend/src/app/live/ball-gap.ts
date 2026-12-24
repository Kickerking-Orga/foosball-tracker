import { distance, type Point } from '../vision/geometry';
import type { TableProfile } from '../vision/table';
import type { Pose } from './goal-chapters';

/** Up to this long a hidden ball is estimated. After one second the mean error is a ball's width. */
const MAX_GAP = 1;
/** Pictures that give the direction of the ball on each side of the gap. */
const RUN = 4;
const RUN_SECONDS = 0.15;
/** Faster than any shot (mm/s): the ball was picked up and put back, or the track was wrong. */
const MAX_SPEED = 20000;

/**
 * Pictures that still have no ball get the place the networks suppose. Call it only for poses no
 * later picture can repair any more, because the repairs look for poses without a ball.
 */
export function fillGuesses(poses: Pose[]): Pose[] {
  for (const pose of poses) {
    if (pose.ball || !pose.guess || broken(pose)) continue;
    pose.ball = pose.guess;
    pose.covered = pose.reconstructed = true;
  }
  return poses;
}

const measured = (pose: Pose) => !!pose.ball && !pose.covered && !pose.pin && !pose.reconstructed;
const broken = (pose: Pose) => !!pose.outsideView || !!pose.action?.goal;

/** Pictures without a ball before `back`. Null if there are none, or play stopped in between. */
function gapBefore(poses: Pose[], back: number, factor: number) {
  let start = back - 1;
  while (start >= 0 && !poses[start]!.ball) {
    if (broken(poses[start]!)) return null;
    start--;
  }
  if (start < 0 || start === back - 1 || broken(poses[start]!)) return null;
  const end = poses[Math.min(back, poses.length - 1)]!;
  return end.time - poses[start]!.time > MAX_GAP * factor ? null : start;
}

/** First of at most `RUN` measured poses up to `last`. */
function runStart(poses: Pose[], last: number) {
  let i = last;
  while (i >= 0 && last - i < RUN && measured(poses[i]!)) i--;
  return i + 1;
}

/** Keeps an open gap and the approach to it together across scan batches. */
export function gapCut(poses: Pose[], factor: number): number {
  const back = runStart(poses, poses.length - 1);
  const start = poses.length - back < RUN ? gapBefore(poses, back, factor) : null;
  return start === null ? poses.length : Math.max(0, start - RUN);
}

/** Velocity (mm per media second), null with fewer than three pictures in a row. */
function velocity(poses: Pose[], still: boolean): Point | null {
  if (still) return { x: 0, y: 0 };
  if (poses.length < 3) return null;
  const mean = poses.reduce((sum, p) => sum + p.time, 0) / poses.length;
  let x = 0;
  let y = 0;
  let square = 0;
  for (const { time, ball } of poses) {
    x += (time - mean) * ball!.x;
    y += (time - mean) * ball!.y;
    square += (time - mean) ** 2;
  }
  return square ? { x: x / square, y: y / square } : null;
}

/**
 * Recorded video only: once the ball is back, estimates its way while it was hidden from position
 * and direction on both sides (cubic Hermite curve). Call it for every new pose, after the repairs
 * that know which figure holds the ball. The points are for display and never enter statistics.
 */
export function bridgeGap(poses: Pose[], factor: number, profile: TableProfile): number {
  let last = poses.length - 1;
  if (last < 2) return 0;
  // The ball may vanish again after a glimpse. Then its few pictures have to do.
  const glimpse = !measured(poses[last]!);
  if (glimpse) last--;
  const back = runStart(poses, last);
  if (back > last || (!glimpse && last - back + 1 < RUN)) return 0;
  const start = gapBefore(poses, back, factor);
  if (start === null) return 0;
  const [from, to] = [poses[start]!, poses[back]!];
  const [a, b] = [from.ball!, to.ball!];
  const span = to.time - from.time;
  if (distance(a, b) > (MAX_SPEED * span) / factor + profile.ballDiameter) return 0;
  let first = start;
  while (
    first > 0 &&
    start - first < RUN - 1 &&
    poses[first - 1]!.ball &&
    !poses[first - 1]!.reconstructed &&
    from.time - poses[first - 1]!.time <= RUN_SECONDS * factor
  )
    first--;
  const after = poses.slice(back, last + 1);
  // A shot that was lost and came back must not swing out across the whole table.
  const limit = (3 * Math.max(distance(a, b), profile.ballDiameter)) / span;
  const direction = (run: Pose[], still = false) => {
    const { x, y } = velocity(run, still) ?? { x: (b.x - a.x) / span, y: (b.y - a.y) / span };
    const scale = Math.min(1, limit / Math.hypot(x, y) || 0);
    return { x: x * scale, y: y * scale };
  };
  const v = direction(poses.slice(first, start + 1), from.pin || !!from.holding);
  const w = direction(after);
  const radius = profile.ballDiameter / 2;
  for (const pose of poses.slice(start + 1, back)) {
    const t = (pose.time - from.time) / span;
    const curve = (axis: 'x' | 'y', size: number) =>
      Math.min(
        size - radius,
        Math.max(
          radius,
          a[axis] * (2 * t ** 3 - 3 * t ** 2 + 1) +
            v[axis] * span * (t ** 3 - 2 * t ** 2 + t) +
            b[axis] * (3 * t ** 2 - 2 * t ** 3) +
            w[axis] * span * (t ** 3 - t ** 2),
        ),
      );
    pose.ball = { x: curve('x', profile.length), y: curve('y', profile.width) };
    pose.covered = pose.reconstructed = true;
  }
  return back - start - 1;
}
