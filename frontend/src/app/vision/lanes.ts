import {RAISED_TILT, type RodObservation} from './figure-detector';
import type {Point} from './geometry';
import {
  attackDirection,
  goalMouth,
  maxContactReach,
  nearestRod,
  targetGoalX,
  type Rod,
  type TableProfile,
} from './table';

export type LaneKind = 'shot' | 'bank' | 'pass';

export interface Lane {
  kind: LaneKind;
  /** The two boundary paths of the open corridor (ball -> [bounce ->] target). */
  edges: [Point[], Point[]];
  /** Path of the ball centre through the middle of the gap – the safest line. */
  center: Point[];
  /** Width of the open target segment in mm. */
  width: number;
  targetRod?: Rod;
}

export interface LaneAnalysis {
  rod: Rod;
  lanes: Lane[];
}

export interface LaneOptions {
  /** How far from its rod a figure reaches the ball (mm), for telling shots from passes. */
  reach: number;
  /** Direct shots at the goal. */
  shots: boolean;
  bankShots: boolean;
  passes: boolean;
  /** Also search the rod for ball positions with wider gaps (see `findBestPositions`). */
  bestPositions: boolean;
  /** Up to this many best positions per kind of play, each through another gap; default 1. */
  bestPositionCount?: number;
  /** Target sampling step in mm. */
  step: number;
}

/**
 * A ball grazing the inside of a post is deflected into the goal as long as its centre passes
 * at least this many ball radii inside the post: hitting the post corner, the velocity component
 * along the contact normal is reversed (restitution ~0.5) and the ball keeps moving into the goal
 * when the normal points mostly across the goal, i.e. sin(angle) > 1/sqrt(1 + e) ≈ 0.82.
 */
export const INNER_POST_FACTOR = 0.55;

export const DEFAULT_LANE_OPTIONS: LaneOptions = {
  reach: 60,
  shots: true,
  bankShots: true,
  passes: true,
  bestPositions: true,
  bestPositionCount: 1,
  step: 3,
};

type Wall = 'none' | 'low' | 'high';

function lateralReach(profile: TableProfile): number {
  // Both the lateral shift and the ball centre are measured per frame.
  const tolerance = 0.1 * profile.ballDiameter;
  return (profile.figure.footWidth + profile.ballDiameter) / 2 + 2 * tolerance;
}

/**
 * A pin can project just beyond halfway to the opposing shaft. Check which
 * visible foot actually lines up with the ball, including the direction of
 * the leg. The same test applies to front and back pins on either team.
 */
export function alignedRod(
  ball: Point,
  observations: RodObservation[],
  profile: TableProfile,
): Rod | null {
  const {pivotToFoot} = profile.figure;
  const radius = profile.ballDiameter / 2;
  const lateral = lateralReach(profile);
  const limit = maxContactReach(profile);
  let best: Rod | null = null;
  let error = Infinity;
  for (const observation of observations) {
    const {rod, figures, seen} = observation;
    const dx = ball.x - rod.x;
    if (Math.abs(dx) > limit) continue;
    const turn =
      observation.tilt ?? (observation.raised ? (observation.raisedForward ? 1 : -1) : 0);
    const extension = attackDirection(rod.team) * pivotToFoot * Math.sin((turn * Math.PI) / 2);
    if (extension * dx < 0 && Math.abs(extension) > radius) continue;
    for (let i = 0; i < figures.length; i++) {
      const dy = Math.abs(figures[i]! - ball.y);
      if (!seen[i] || dy > lateral) continue;
      const residual = Math.hypot(dx - extension, dy);
      if (residual < error) {
        best = rod;
        error = residual;
      }
    }
  }
  return best;
}

/**
 * A fast turn can leave both apparent foot angles pointing away from the
 * ball for a frame. When both shafts could reach it, compare their visible
 * players in units of longitudinal and lateral reach. This tie-breaker is
 * only for the overlay and cannot establish a measured shot contact.
 */
export function laneRod(
  ball: Point,
  observations: RodObservation[],
  profile: TableProfile,
  contact = alignedRod(ball, observations, profile),
): Rod | null {
  if (contact) return contact;
  const nearest = nearestRod(profile, ball.x);
  const reach = maxContactReach(profile);
  const lateral = lateralReach(profile);
  let best = nearest;
  let distance = Infinity;
  let candidates = 0;
  for (const {rod, figures, seen} of observations) {
    const dx = Math.abs(ball.x - rod.x) / reach;
    if (dx > 1) continue;
    let dy = Infinity;
    for (let i = 0; i < figures.length; i++) {
      if (seen[i]) dy = Math.min(dy, Math.abs(figures[i]! - ball.y) / lateral);
    }
    if (dy > 1) continue;
    candidates++;
    const score = dx * dx + dy * dy;
    if (score < distance) {
      best = rod;
      distance = score;
    }
  }
  return candidates >= 2 ? best : nearest;
}

/**
 * Open shooting and passing corridors from the ball. Prefer a confirmed
 * holder, then the aligned foot. A dead ball falls back to the closest rod.
 * Every figure between ball and target blocks, the team's own
 * ones included. Bank shots are only offered from the goalie and the 2-man rod; for pass
 * targets see `passTargets`.
 */
export function findLanes(
  ball: Point,
  observations: RodObservation[],
  profile: TableProfile,
  options: LaneOptions = DEFAULT_LANE_OPTIONS,
  contact?: Rod | null,
): LaneAnalysis | null {
  const rod = laneRod(ball, observations, profile, contact);
  if (!rod) {
    return null;
  }

  const ballRadius = profile.ballDiameter / 2;
  const blockRadius = profile.figureWidth / 2 + ballRadius;
  const lanes: Lane[] = [];

  const goalX = targetGoalX(profile, rod.team);
  const mouth = goalMouth(profile);
  const banks = options.bankShots && (rod.role === 'goalie' || rod.role === 'defense');
  const walls: Wall[] = [
    ...(options.shots ? (['none'] as const) : []),
    ...(banks ? (['low', 'high'] as const) : []),
  ];
  const shotBlockers = figuresBetween(observations, rod, ball.x, goalX);
  for (const wall of walls) {
    lanes.push(
      ...openLanes(
        ball,
        goalX,
        mouth.min + ballRadius * INNER_POST_FACTOR,
        mouth.max - ballRadius * INNER_POST_FACTOR,
        wall,
        shotBlockers,
        blockRadius,
        profile,
        options.step,
      ).map((lane) => ({...lane, kind: wall === 'none' ? ('shot' as const) : ('bank' as const)})),
    );
  }

  for (const targetRod of options.passes ? passTargets(profile, rod) : []) {
    const blockers = figuresBetween(observations, rod, ball.x, targetRod.x);
    lanes.push(
      ...openLanes(
        ball,
        targetRod.x,
        ballRadius,
        profile.width - ballRadius,
        'none',
        blockers,
        blockRadius,
        profile,
        options.step,
      ).map((lane) => ({...lane, kind: 'pass' as const, targetRod})),
    );
  }

  return {rod, lanes};
}

/**
 * Own rods a pass can go to, nearest first: from the 2-man rod only the 3-man rod, from every
 * other rod all own rods further forward (goalie -> 2-man, 5-man and 3-man rod).
 */
export function passTargets(profile: TableProfile, rod: Rod): Rod[] {
  const forward =
    rod.team === 'home'
    ? profile.rods.filter((r) => r.x > rod.x)
    : profile.rods.filter((r) => r.x < rod.x).reverse();
  const own = forward.filter((r) => r.team === rod.team);
  return rod.role === 'defense' ? own.filter((r) => r.role === 'attack') : own;
}

/**
 * Ball positions (table y of the ball centre) from which a straight shot – parallel to the table –
 * passes every figure in the way and goes in, inner post included.
 */
export function straightShotGaps(
  ballX: number,
  rod: Rod,
  observations: RodObservation[],
  profile: TableProfile,
): { from: number; to: number }[] {
  const ballRadius = profile.ballDiameter / 2;
  const blockRadius = profile.figureWidth / 2 + ballRadius;
  const mouth = goalMouth(profile);
  let gaps = [
    {
      from: mouth.min + ballRadius * INNER_POST_FACTOR,
      to: mouth.max - ballRadius * INNER_POST_FACTOR,
    },
  ];
  const goalX = targetGoalX(profile, rod.team);
  for (const blocker of figuresBetween(observations, rod, ballX, goalX)) {
    for (const f of blocker.figures) {
      gaps = gaps
        .flatMap((gap) => [
          {from: gap.from, to: Math.min(gap.to, f - blockRadius)},
          {from: Math.max(gap.from, f + blockRadius), to: gap.to},
        ])
        .filter((gap) => gap.to > gap.from);
    }
  }
  return gaps;
}

interface Blocker {
  x: number;
  figures: number[];
}

/** Figures of both teams on the rods between ball and target, without the rod playing the ball. */
function figuresBetween(
  observations: RodObservation[],
  rod: Rod,
  fromX: number,
  toX: number,
): Blocker[] {
  const lo = Math.min(fromX, toX);
  const hi = Math.max(fromX, toX);
  // Figures of a raised rod lie flat above the ball.
  return observations
    .filter((o) => {
      const raised = o.tilt === undefined ? o.raised : Math.abs(o.tilt) >= RAISED_TILT;
      return !raised && o.rod.index !== rod.index && o.rod.x > lo && o.rod.x < hi;
    })
    .map((o) => ({x: o.rod.x, figures: o.figures}));
}

function openLanes(
  ball: Point,
  targetX: number,
  minY: number,
  maxY: number,
  wall: Wall,
  blockers: Blocker[],
  blockRadius: number,
  profile: TableProfile,
  step: number,
): Omit<Lane, 'kind'>[] {
  const W = profile.width;
  const ballRadius = profile.ballDiameter / 2;
  // Bank shots are straight lines in the table mirrored at the wall; the ball centre bounces
  // one radius away from the wall.
  const low = ballRadius;
  const high = W - ballRadius;
  const unfold = (y: number) => (wall === 'low' ? 2 * low - y : wall === 'high' ? 2 * high - y : y);
  const fold = (y: number) => (y < low ? 2 * low - y : y > high ? 2 * high - y : y);

  const targets: number[] = [];
  for (let y = minY; y <= maxY + 1e-6; y += step) {
    targets.push(y);
  }

  const open = targets.map((target) => {
    const ty = unfold(target);
    for (const blocker of blockers) {
      const t = (blocker.x - ball.x) / (targetX - ball.x);
      const y = fold(ball.y + (ty - ball.y) * t);
      if (blocker.figures.some((f) => Math.abs(f - y) < blockRadius)) {
        return false;
      }
    }
    return true;
  });

  const path = (target: number): Point[] => {
    const end = {x: targetX, y: target};
    if (wall === 'none') {
      return [ball, end];
    }
    const ty = unfold(target);
    const wallY = wall === 'low' ? low : high;
    const t = (wallY - ball.y) / (ty - ball.y);
    return [ball, {x: ball.x + (targetX - ball.x) * t, y: wallY}, end];
  };

  const lanes: Omit<Lane, 'kind'>[] = [];
  let start = -1;
  for (let i = 0; i <= targets.length; i++) {
    const isOpen = i < targets.length && open[i];
    if (isOpen && start < 0) {
      start = i;
    }
    if (!isOpen && start >= 0) {
      // A single open sample is too narrow to be a real chance.
      if (i - start >= 2) {
        const a = targets[start]!;
        const b = targets[i - 1]!;
        lanes.push({
                     edges: [path(a), path(b)],
                     center: path((a + b) / 2),
                     width: b - a + profile.ballDiameter,
                   });
      }
      start = -1;
    }
  }
  return lanes;
}

/**
 * The direct shot lane a shot crossing the goal line at `y` (ball centre) went through, or null
 * if it went through none of them.
 */
export function laneAt(lanes: Lane[], y: number): Lane | null {
  return (
    lanes.find((lane) => {
      if (lane.kind !== 'shot') {
        return false;
      }
      const a = lane.edges[0][lane.edges[0].length - 1]!.y;
      const b = lane.edges[1][lane.edges[1].length - 1]!.y;
      return y >= Math.min(a, b) && y <= Math.max(a, b);
    }) ?? null
  );
}
