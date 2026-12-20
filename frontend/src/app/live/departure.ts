import type {BallSample} from '../vision/shot-style';
import type {Pose} from './goal-chapters';

/** The second streak confirms the first one. Restore the first sample
 * and at most one intervening, obscured frame in the presentation buffer. */
export function restoreDeparture(poses: Pose[], departure: BallSample, factor: number): void {
  const end = poses.at(-1);
  if (!end?.ball) return;
  const time = departure.t * factor;
  let i = poses.length - 2;
  if (i >= 0 && poses[i]!.time > time + 0.00001) i--;
  if (
    i < 0 ||
    Math.abs(poses[i]!.time - time) > 0.00001 ||
    end.time <= time ||
    end.time - time > 0.055 * factor
  )
    return;
  for (const pose of poses.slice(i, -1)) {
    if (pose.interrupted || (pose.ball && !pose.covered && !pose.pin)) return;
  }
  for (let j = i; j < poses.length - 1; j++) {
    const pose = poses[j]!;
    const t = j === i ? 0 : (pose.time - time) / (end.time - time);
    pose.ball = {
      x: departure.p.x + (end.ball.x - departure.p.x) * t,
      y: departure.p.y + (end.ball.y - departure.p.y) * t,
    };
    pose.pin = false;
    pose.covered = true;
    pose.holding = undefined;
  }
}
