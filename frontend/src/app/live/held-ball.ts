import {RAISED_TILT} from '../vision/figure-detector';
import {distance} from '../vision/geometry';
import type {TableProfile} from '../vision/table';
import type {Pose} from './goal-chapters';

export const MAX_HOLD = 5;
export const PASS_BUFFER = 0.16;
const EDGE_DRIFT = 0.25;

/** Last actual position before the gap. A partially visible edge can drift
 * with the toe, so prefer a recent unobscured centre when available. */
function anchor(poses: Pose[], from: number, factor: number) {
  let i = from;
  while (i >= 0 && !poses[i]!.ball) {
    if (poses[i]!.interrupted || poses[from]!.time - poses[i]!.time > MAX_HOLD * factor) return -1;
    i--;
  }
  if (i < 0 || poses[i]!.interrupted || poses[i]!.reconstructed) return -1;
  // A contact shadow may fade while the foot is moving. Its last inferred
  // centre can sit beside the foot. Keep the preceding measured contact as
  // the anchor for this short run, including across worker batch boundaries.
  if (poses[i]!.pin && !poses[i]!.holding) {
    let k = i;
    while (k > 0 && poses[k]!.pin && poses[i]!.time - poses[k - 1]!.time <= PASS_BUFFER * factor)
      k--;
    const measured = poses[k]!;
    if (
      measured.ball &&
      measured.holding &&
      !measured.pin &&
      !measured.covered &&
      !measured.reconstructed &&
      !measured.interrupted &&
      poses[k + 1]?.holding?.rod === measured.holding.rod
    )
      return k;
  }
  let j = i;
  while (
    j > 0 &&
    poses[j]!.covered &&
    !poses[j]!.holding &&
    poses[j - 1]!.ball &&
    !poses[j - 1]!.interrupted &&
    poses[i]!.time - poses[j - 1]!.time <= EDGE_DRIFT * factor
  )
    j--;
  return poses[j]!.covered ? i : j;
}

function adjacent(pose: Pose, profile: TableProfile) {
  const d = profile.ballDiameter;
  const ball = pose.ball!;
  if (!pose.holding && (pose.speed ?? 0) > 6 * d) return;
  for (const rod of profile.rods) {
    const row = pose.rods[rod.index];
    if (
      !row ||
      Math.abs(row[2]) >= RAISED_TILT ||
      Math.abs(ball.x - rod.x) > 1.5 * d ||
      (pose.holding && pose.holding.rod !== rod.index)
    )
      continue;
    for (const [j, y] of rod.figures.entries()) {
      const offset = y - rod.figures[0]!;
      if (row[1] & (1 << j) && Math.abs(ball.y - row[0] - offset) <= 1.35 * d)
        return {rod, j, offset};
    }
  }
  return;
}

/**
 * A ball can stop just behind the toe. In that case the last visible edge
 * can be much closer to the returning ball than the earlier full centre.
 * Wait for at least three consistent direct observations of the return.
 * The caller still checks the same visible, lowered figure throughout.
 */
function quietReturn(poses: Pose[], factor: number, profile: TableProfile) {
  const last = poses.length - 1;
  const tail = poses[last]!;
  if (!tail.ball || tail.covered || tail.holding || tail.pin || tail.interrupted) return;
  const d = profile.ballDiameter;
  let end = last;
  while (end > 0 && poses[end - 1]!.ball) {
    const p = poses[end - 1]!;
    if (
      p.interrupted ||
      p.pin ||
      p.holding ||
      p.covered ||
      tail.time - p.time > PASS_BUFFER * factor ||
      poses[end]!.time <= p.time ||
      poses[end]!.time - p.time > 0.1 * factor ||
      distance(p.ball!, tail.ball) > 0.2 * d
    )
      return;
    end--;
  }
  if (end < 2) return;
  const back = poses[end]!;
  let start = end - 2;
  while (start >= 0 && !poses[start]!.ball) {
    if (back.time - poses[start]!.time > 0.7 * factor || poses[start]!.interrupted) return;
    start--;
  }
  if (start < 0) return;
  const before = poses[start]!;
  const gap = (back.time - before.time) / factor;
  if (
    before.interrupted ||
    before.reconstructed ||
    before.pin ||
    before.holding ||
    (before.speed ?? 0) > 3 * d ||
    (back.speed ?? 0) > 3 * d ||
    gap <= 0
  )
    return;
  const a = before.ball!,
    b = back.ball!;
  if (before.covered) {
    if (gap > 0.45 || distance(a, b) > 0.5 * d) return;
  } else if (gap > 0.7 || distance(a, b) > 0.6 * d || Math.abs(a.y - b.y) > 0.2 * d) return;
  return {start, end, confirmed: last - end >= 2 && tail.time - back.time >= 0.03 * factor};
}

/** A rim can reappear a few frames before the pin is confirmed. Keep the
 * earlier gap pending, but never use a reconstruction as its endpoint. */
function beforeRim(poses: Pose[], from: number, factor: number) {
  let i = from;
  while (
    i >= 0 &&
    poses[i]!.covered &&
    poses[i]!.reconstructed &&
    !poses[i]!.holding &&
    poses[from]!.time - poses[i]!.time <= PASS_BUFFER * factor
  )
    i--;
  return i >= 0 && !poses[i]!.ball ? i : from;
}

/** Keep a plausible unfinished hold across scan batches. The short pass and
 * departure buffer is retained even when there is no candidate for a hold. */
export function poseBatchCut(poses: Pose[], factor: number, profile: TableProfile): number {
  if (!poses.length) return 0;
  const end = poses.at(-1)!;
  const cut = poses.findIndex((p) => end.time - p.time <= PASS_BUFFER * factor);
  const pending = quietReturn(poses, factor, profile);
  if (pending && !pending.confirmed) return Math.min(cut, pending.start);
  const i = anchor(poses, beforeRim(poses, poses.length - 1, factor), factor);
  if (i < 0 || i >= cut || end.time - poses[i]!.time > MAX_HOLD * factor) return cut;
  return adjacent(poses[i]!, profile) ? i : cut;
}

/** After a new observation, fill a bounded occlusion under the same visible,
 * lowered figure. These poses are for display only. Never infer a new pin. */
export function bridgeHeldBall(poses: Pose[], factor: number, profile: TableProfile): number {
  if (poses.length < 3 || !poses.at(-1)!.ball) return 0;
  const before = beforeRim(poses, poses.length - 2, factor);
  const repeated = !!poses[before]!.ball;
  const quiet = repeated ? quietReturn(poses, factor, profile) : undefined;
  if (repeated && !quiet?.confirmed) return 0;
  const endIndex = quiet?.end ?? poses.length - 1;
  const end = poses[endIndex]!;
  if (!end.ball || end.interrupted || (end.covered && !end.holding)) return 0;
  const i = quiet?.start ?? anchor(poses, before, factor);
  if (i < 0) return 0;
  const start = poses[i]!;
  const gap = end.time - start.time;
  if (gap <= 0 || gap > MAX_HOLD * factor) return 0;
  const foot = adjacent(start, profile);
  const last = adjacent(end, profile);
  if (!foot || last?.rod !== foot.rod || last.j !== foot.j) return 0;
  const {rod, j, offset} = foot;
  const a = start.ball!,
    b = end.ball;
  const d = profile.ballDiameter;
  if ((a.x - rod.x) * (b.x - rod.x) < 0) return 0;
  if (before < endIndex - 1 && (!start.pin || !end.pin)) return 0;
  if (quiet) {
    // Stay on the same side of the shaft with a clear margin even after the gap.
    if (Math.min(Math.abs(a.x - rod.x), Math.abs(b.x - rod.x)) < 0.2 * d) return 0;
  } else if (Math.abs(a.x - b.x) > 0.4 * d) return 0;
  const dy0 = a.y - start.rods[rod.index]![0] - offset;
  const dy1 = b.y - end.rods[rod.index]![0] - offset;
  let resting = !!quiet || distance(a, b) <= d * 0.55;
  let previous = start;
  for (let k = i + 1; k < poses.length; k++) {
    const p = poses[k]!;
    const dt = (p.time - previous.time) / factor;
    const row = p.rods[rod.index];
    if (p !== end && (p.holding || p.pin)) {
      if (
        !p.pin ||
        !p.ball ||
        !start.holding ||
        p.time - start.time > PASS_BUFFER * factor ||
        (p.holding && p.holding.rod !== rod.index) ||
        (p.ball.x - rod.x) * (a.x - rod.x) < 0 ||
        distance(p.ball, a) > d
      )
        return 0;
    }
    if (
      p.interrupted ||
      dt <= 0 ||
      dt > 0.100001 ||
      !row ||
      Math.abs(row[2]) >= RAISED_TILT ||
      !(row[1] & (1 << j)) ||
      Math.abs(row[0] - previous.rods[rod.index]![0]) > 4 + 1800 * dt
    )
      return 0;
    const lateral = Math.abs(row[0] + offset - (a.y + b.y) / 2);
    if (quiet && k <= endIndex && lateral > d) return 0;
    if (lateral > 1.35 * d) resting = false;
    previous = p;
  }
  if (quiet && !resting) return 0;
  // With a moving foot, require evidence of the same relative contact on
  // both sides. A full swing and return can have almost stationary endpoints.
  if (
    !resting &&
    ((start.covered && !start.holding) ||
      Math.max(Math.abs(dy0), Math.abs(dy1)) > 0.8 * d ||
      Math.abs(dy0 - dy1) > 0.6 * d)
  )
    return 0;
  const fills = [];
  for (let k = i + 1; k < endIndex; k++) {
    const p = poses[k]!;
    const t = (p.time - start.time) / gap;
    const x = a.x + t * (b.x - a.x);
    const y = resting
      ? a.y + t * (b.y - a.y)
      : p.rods[rod.index]![0] + offset + dy0 + t * (dy1 - dy0);
    if (y < d / 2 || y > profile.width - d / 2) return 0;
    if (k > before) {
      if (!p.ball || distance(p.ball, {x, y}) > d / 2) return 0;
      continue;
    }
    if (!p.pin) fills.push({p, ball: {x, y}});
  }
  fills.forEach(({p, ball}) => {
    p.ball = ball;
    p.covered = true;
    p.reconstructed = true;
  });
  return fills.length;
}
