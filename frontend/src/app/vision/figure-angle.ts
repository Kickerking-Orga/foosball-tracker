import type {Point} from './geometry';
import {attackDirection, type Rod, type TableProfile} from './table';

const steps = 9;
const turns = Array.from({length: 2 * steps + 1}, (_, i) => {
  const theta = ((i - steps) * Math.PI) / (steps * 2);
  return {sin: Math.sin(theta), cos: Math.cos(theta)};
});

type Project = (p: Point, height: number) => Point;

/**
 * Fit the projected head and boot together. Use local image axes at each
 * pivot so the same physical angle can look quite different at the two ends.
 * Positive values turn the toes towards the opponent, for either team.
 */
export function figureTilt(
  profile: TableProfile,
  rod: Rod,
  figures: number[],
  seen: boolean[],
  coarse: number,
  project: Project,
  match: (x: number, y: number) => number,
): number {
  const {rodHeight: z, figure} = profile;
  const foot = figure.pivotToFoot;
  const head = figure.headAbovePivot / foot;
  const sign = attackDirection(rod.team);
  const scores = new Float32Array(turns.length);
  let count = 0;
  for (const [k, y] of figures.entries()) {
    if (!seen[k]) continue;
    const c = project({x: rod.x, y}, z);
    const horizontal = project({x: rod.x + sign * foot, y}, z);
    const vertical = project({x: rod.x, y}, z - foot);
    const across = project({x: rod.x, y: y + figure.footWidth}, z);
    const wx = across.x - c.x,
      wy = across.y - c.y;
    const reach = Math.hypot(horizontal.x - c.x, horizontal.y - c.y);
    // Fewer than five pixels over a whole swing do not resolve a partial turn.
    if (reach < 5) continue;
    count++;
    for (let i = 0; i < turns.length; i++) {
      const turn = i - steps;
      if (coarse && turn !== 0 && Math.sign(turn) !== coarse) continue;
      const {sin, cos} = turns[i]!;
      const dx = (horizontal.x - c.x) * sin + (vertical.x - c.x) * cos;
      const dy = (horizontal.y - c.y) * sin + (vertical.y - c.y) * cos;
      const size = Math.hypot(dx, dy);
      if (size < reach * 0.28) continue;
      const contrast = (d: number) => {
        const x = c.x + dx * d,
          yy = c.y + dy * d;
        // A broad patch of turf or the shaft itself has little lateral contrast.
        return (
          (match(x, yy) * 2 +
            match(x + wx * 0.25, yy + wy * 0.25) +
            match(x - wx * 0.25, yy - wy * 0.25)) /
            4 -
          (match(x + wx, yy + wy) + match(x - wx, yy - wy)) / 2
        );
      };
      // The boot and the head must both end where the model predicts.
      // Ignore the centre section, often a white stripe or a metal bolt.
      const pad = ((reach * figure.footDepth * 0.5) / foot + 0.8) / size;
      const toe = contrast(0.85);
      const crown = contrast(-head * 0.8);
      const end = contrast(1 + pad);
      const behind = contrast(-head - pad);
      scores[i] +=
        0.55 * (toe + crown) +
        0.45 * Math.min(toe, crown) -
        0.55 * (Math.max(0, end) + Math.max(0, behind));
    }
  }
  if (!count) return coarse;
  let best = steps;
  for (let i = 0; i < scores.length; i++) if (scores[i]! > scores[best]!) best = i;
  const score = scores[best]!;
  // A nearly end-on view can project opposite turns onto the same pixels.
  // Keep the separately measured direction when the fit is ambiguous.
  const degrees = Math.abs(best - steps) * 10;
  if (score < 0.72 * count || degrees < 20 || score < scores[steps]! + 0.23 * count) return coarse;
  if (coarse) {
    if (degrees < 60 || score < scores[steps + steps * coarse]! + 0.1 * count) return coarse;
  } else {
    if (degrees > 50 || score < scores[steps * 2 - best]! + 0.25 * count) return coarse;
  }
  // Refine between the two adjacent probes using the peak's curvature.
  const left = scores[best - 1] ?? score;
  const right = scores[best + 1] ?? score;
  const curvature = 2 * score - left - right;
  const fraction = curvature > 0 ? (right - left) / (2 * curvature) : 0;
  return (best - steps + fraction) / steps;
}
