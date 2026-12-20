import type {RodObservation} from './figure-detector';
import type {Point} from './geometry';
import {
  findLanes,
  laneRod,
  straightShotGaps,
  type Lane,
  type LaneKind,
  type LaneOptions,
} from './lanes';
import {targetGoalX, type Rod, type TableProfile} from './table';

/** Best place to carry the ball to before one kind of play. */
export interface BestPosition {
  kind: LaneKind;
  /** 0 for the best position of its kind, then the alternatives through other gaps. */
  rank: number;
  /** Straight shot, parallel to the table. */
  straight: boolean;
  /** Ball position to play from. */
  from: Point;
  /** Widest open gap from there (mm). */
  width: number;
  lane: Lane;
}

export interface PositionAnalysis {
  rod: Rod;
  /**
   * Lateral range (table y) the rod's figures can carry the ball through, passing it from one
   * figure to the next – across the whole table where their strokes join up.
   */
  range: [number, number];
  /** Per kind of play (shot, bank shot, pass) the best positions, best first. */
  best: BestPosition[];
}

/** Lateral sampling step along the rod (mm). */
const POSITION_STEP = 5;
/** Gaps this close to the widest one count as equal; then the shorter way wins (mm). */
const WIDTH_TOLERANCE = 6;
/** Coarser target sampling than for the live lanes, the search runs many lane analyses. */
const MIN_TARGET_STEP = 4;
const KINDS: LaneKind[] = ['shot', 'bank', 'pass'];
/** Narrower straight gaps are no real chance (mm, ball centre positions). */
const MIN_STRAIGHT_GAP = 2;

/**
 * Where the figure at the ball should carry it before playing, e.g. for a pin shot from the
 * 2-man rod: every lateral position the rod's figures can take the ball to (also by passing it to
 * the next figure), over the whole width of the table, is tried against the figures as
 * they stand now, and per kind of play the one with the widest open gap is kept. Among nearly
 * equal gaps the shorter way wins. With `bestPositionCount` above 1 the next options go through
 * other gaps. A straight shot always beats an angled one: angled shots only follow after every
 * straight gap in reach.
 */
export function findBestPositions(
  ball: Point,
  observations: RodObservation[],
  profile: TableProfile,
  options: LaneOptions,
  rod = laneRod(ball, observations, profile),
): PositionAnalysis | null {
  if (!rod) {
    return null;
  }
  const figures = observations.find((o) => o.rod.index === rod.index)?.figures ?? [];
  if (figures.length !== rod.figures.length) {
    return null;
  }

  let k = 0;
  figures.forEach((f, i) => {
    if (Math.abs(f - ball.y) < Math.abs(figures[k]! - ball.y)) {
      k = i;
    }
  });
  // The figure at the ball keeps its distance to it; any other figure takes the ball wherever it
  // still touches its foot.
  const offset = ball.y - figures[k]!;
  const touch = profile.figureWidth / 2 + profile.ballDiameter / 2;
  const reach = rod.figures.map((rest, j) =>
                                  j === k
                                  ? [rest - rod.travel + offset, rest + rod.travel + offset]
                                  : [rest - rod.travel - touch, rest + rod.travel + touch],
  );
  const reachable = (y: number) => reach.some(([a, b]) => y >= a! - 1e-6 && y <= b! + 1e-6);
  const ballRadius = profile.ballDiameter / 2;
  const lo = Math.max(ballRadius, Math.min(...reach.map(([a]) => a!)));
  const hi = Math.min(profile.width - ballRadius, Math.max(...reach.map(([, b]) => b!)));
  if (hi < lo) {
    return null;
  }

  const laneOptions = {...options, step: Math.max(options.step, MIN_TARGET_STEP)};
  const candidates = new Map<LaneKind, BestPosition[]>();
  for (let y = lo; y <= hi + 1e-6; y += POSITION_STEP) {
    if (!reachable(y)) {
      continue;
    }
    const from = {x: ball.x, y};
    const widest = new Map<LaneKind, Lane>();
    // The carrier stays the same while comparing hypothetical lateral moves.
    for (const lane of findLanes(from, observations, profile, laneOptions, rod)?.lanes ?? []) {
      const current = widest.get(lane.kind);
      if (!current || lane.width > current.width) {
        widest.set(lane.kind, lane);
      }
    }
    for (const [kind, lane] of widest) {
      const list = candidates.get(kind) ?? [];
      list.push({kind, rank: 0, straight: false, from, width: lane.width, lane});
      candidates.set(kind, list);
    }
  }

  const count = Math.max(1, options.bestPositionCount ?? 1);
  const straight = options.shots
                   ? straightShots(ball, rod, observations, profile, lo, hi).filter((s) => reachable(s.from.y))
                   : [];
  const best: BestPosition[] = [];
  for (const kind of KINDS) {
    const picked = kind === 'shot' ? pickOptions(straight, ball.y, count) : [];
    picked.push(...pickOptions(candidates.get(kind) ?? [], ball.y, count - picked.length, picked));
    best.push(...picked.map((position, rank) => ({...position, rank})));
  }
  return {rod, range: [lo, hi], best};
}

/**
 * Up to `count` options, widest first, each through another gap than the others and than
 * `taken`. Positions next to each other mostly play through the same gap; they are one option.
 */
function pickOptions(
  list: BestPosition[],
  ballY: number,
  count: number,
  taken: BestPosition[] = [],
): BestPosition[] {
  const picked: BestPosition[] = [];
  let rest = list.filter((c) => !taken.some((t) => sameGap(c, t)));
  while (picked.length < count && rest.length > 0) {
    const option = widestNearby(rest, ballY);
    picked.push(option);
    rest = rest.filter((c) => !sameGap(c, option));
  }
  return picked;
}

/**
 * The two lanes take the same way into the same gap: off the same wall (or none), and the target
 * of one lies within the other's gap.
 */
function sameGap(a: BestPosition, b: BestPosition): boolean {
  // A bank lane bounces at its second point, on the wall; its y tells the two walls apart.
  const bounce = (p: BestPosition) => (p.lane.center.length > 2 ? p.lane.center[1]!.y : null);
  const [wallA, wallB] = [bounce(a), bounce(b)];
  if ((wallA === null) !== (wallB === null)) {
    return false;
  }
  if (wallA !== null && Math.abs(wallA - wallB!) > 1) {
    return false;
  }
  const target = (p: BestPosition) => p.lane.center[p.lane.center.length - 1]!.y;
  const gap = (p: BestPosition) => {
    const ends = p.lane.edges.map((edge) => edge[edge.length - 1]!.y);
    return [Math.min(...ends), Math.max(...ends)];
  };
  const within = (y: number, [lo, hi]: number[]) => y >= lo! && y <= hi!;
  return within(target(a), gap(b)) || within(target(b), gap(a));
}

/** Straight gaps the figure can carry the ball into, played through their middle. */
function straightShots(
  ball: Point,
  rod: Rod,
  observations: RodObservation[],
  profile: TableProfile,
  lo: number,
  hi: number,
): BestPosition[] {
  const goalX = targetGoalX(profile, rod.team);
  return straightShotGaps(ball.x, rod, observations, profile)
    .filter((gap) => gap.to - gap.from >= MIN_STRAIGHT_GAP && gap.to >= lo && gap.from <= hi)
    .map((gap) => {
      const y = Math.min(hi, Math.max(lo, (gap.from + gap.to) / 2));
      const from = {x: ball.x, y};
      const edge = (edgeY: number): Point[] => [
        {x: ball.x, y: edgeY},
        {x: goalX, y: edgeY},
      ];
      const width = gap.to - gap.from + profile.ballDiameter;
      const lane: Lane = {
        kind: 'shot',
        edges: [edge(gap.from), edge(gap.to)],
        center: edge(y),
        width,
      };
      return {kind: 'shot', rank: 0, straight: true, from, width, lane};
    });
}

/** The widest option; among nearly equally wide ones the one closest to the ball. */
function widestNearby(list: BestPosition[], ballY: number): BestPosition {
  const widest = Math.max(...list.map((c) => c.width));
  return list
    .filter((c) => c.width >= widest - WIDTH_TOLERANCE)
    .reduce((a, b) => (Math.abs(b.from.y - ballY) < Math.abs(a.from.y - ballY) ? b : a));
}
