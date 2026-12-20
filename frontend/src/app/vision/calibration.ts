import type {Rgb} from './color';
import {applyHomography, computeHomography, distance, type Point} from './geometry';
import type {TableProfile} from './table';

/**
 * All image points are normalised to the video frame, independent of resolution.
 * The visible frame spans 0..1. Extrapolated field corners can be outside it.
 */
export interface Calibration {
  /** Field corners mapped to table (0,0), (length,0), (length,width), (0,width). */
  corners: Point[];
  /**
   * Where the two goalie rods enter the side walls, in the same order as `corners`.
   * Figures sit at rod height, which projects differently than the field surface;
   * without these points the field mapping is used for figures as well.
   */
  rodEnds?: Point[];
  homeColor?: Rgb;
  awayColor?: Rgb;
  /** Reference pitch sampled at calibration time, for recognising cutaways. */
  surfaceColor?: Rgb;
  /** Optional explicit ball sample. Otherwise infer the pigment from the video. */
  ballColor?: Rgb;
}

/**
 * Brings four tapped corners into table order: counter-clockwise on screen, starting so that
 * the first edge is a long side. The home goal ends up on the edge corners[3] -> corners[0].
 * Counter-clockwise is how a real table looks from above: standing at their handles, players
 * have their own goal on the left. `aspect` is videoWidth / videoHeight, needed to compare edge
 * lengths in normalised coordinates.
 */
export function orderCorners(taps: readonly Point[], aspect: number): Point[] {
  if (taps.length !== 4) {
    throw new Error('Need four corners');
  }
  const cx = taps.reduce((s, p) => s + p.x, 0) / 4;
  const cy = taps.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...taps].sort(
    (a, b) => Math.atan2(a.y - cy, (a.x - cx) * aspect) - Math.atan2(b.y - cy, (b.x - cx) * aspect),
  );
  const px = sorted.map((p) => ({x: p.x * aspect, y: p.y}));
  const edge = (i: number) => distance(px[i % 4]!, px[(i + 1) % 4]!);
  const firstPairLonger = edge(0) + edge(2) >= edge(1) + edge(3);
  // Sorted by angle the corners run clockwise on screen (y points down); reversed they run the
  // other way round and keep the long first edge and the home goal edge.
  return (firstPairLonger ? sorted : rotate(sorted, 1)).reverse();
}

/**
 * Calibrations saved before the corners were ordered counter-clockwise show the table mirrored:
 * the handle sides swapped. They are turned the right way round, keeping the home goal.
 */
export function withTableHandedness(calibration: Calibration): Calibration {
  const c = calibration.corners;
  if (c.length !== 4) {
    return calibration;
  }
  let area = 0;
  c.forEach((p, i) => {
    const q = c[(i + 1) % 4]!;
    area += p.x * q.y - q.x * p.y;
  });
  // Positive in screen coordinates means clockwise.
  if (area <= 0) {
    return calibration;
  }
  return {
    ...calibration,
    corners: [...c].reverse(),
    rodEnds: calibration.rodEnds ? [...calibration.rodEnds].reverse() : undefined,
  };
}

/** Swaps which goal counts as the home goal. */
export function swapSides(corners: readonly Point[]): Point[] {
  return rotate(corners, 2);
}

/**
 * Turns the assignment by a quarter. Needed when filming from behind a goal: perspective
 * shortens the long sides, so `orderCorners` may take the goal lines for the long sides.
 */
export function turnCorners(corners: readonly Point[]): Point[] {
  return rotate(corners, 1);
}

/** Assigns each tapped rod end to the nearest field corner, giving the same order as the corners. */
export function orderRodEnds(taps: readonly Point[], corners: readonly Point[]): Point[] {
  const remaining = [...taps];
  return corners.map((corner) => {
    let best = 0;
    for (let i = 1; i < remaining.length; i++) {
      if (distance(remaining[i]!, corner) < distance(remaining[best]!, corner)) {
        best = i;
      }
    }
    return remaining.splice(best, 1)[0]!;
  });
}

export function tableCorners(profile: TableProfile): Point[] {
  return [
    {x: 0, y: 0},
    {x: profile.length, y: 0},
    {x: profile.length, y: profile.width},
    {x: 0, y: profile.width},
  ];
}

/** Endpoints of the two outer penalty lines, in perimeter order from the home end. */
export function penaltyFronts(profile: TableProfile): Point[] | null {
  if (!(profile.markingWidth > 0)) return null;
  const points: Point[] = [];
  for (const mark of profile.markings) {
    if (mark.kind !== 'line' || mark.area !== 'penalty') continue;
    if (mark.points.length !== 4) return null;
    const [, a, b] = mark.points;
    points.push(b!, a!);
  }
  if (
    points.length !== 4 ||
    !points.every((p) => p.x > 0 && p.x < profile.length && p.y > 0 && p.y < profile.width) ||
    points[0]!.x >= points[2]!.x ||
    points[0]!.y <= points[1]!.y ||
    points[2]!.y >= points[3]!.y
  ) {
    return null;
  }
  return points;
}

/** Winding of four visible taps in perimeter order, or zero for an unusable quadrilateral. */
export function tapWinding(taps: readonly Point[]): number {
  if (taps.length !== 4 || !taps.every(({x, y}) => x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
    return 0;
  }
  const turns = taps.map((a, i) => {
    const b = taps[(i + 1) % 4]!;
    const c = taps[(i + 2) % 4]!;
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  });
  // A convex quadrilateral must turn the same way at each vertex.
  // Reject nearly collinear triples as well as duplicate or crossed taps.
  const winding = Math.sign(turns[0]!);
  return turns.every((t) => t * winding > 1e-4) ? winding : 0;
}

/**
 * Tap one front line, then the other starting at the same side rail as tap 2.
 * Either winding is valid. Keep the first goal at home and the table unmirrored.
 */
export function cornersFromPenaltyAreas(
  profile: TableProfile,
  taps: readonly Point[],
): Point[] | null {
  const fronts = penaltyFronts(profile);
  const winding = tapWinding(taps);
  if (!fronts || !winding) return null;
  const ordered = winding < 0 ? taps : [taps[1]!, taps[0]!, taps[3]!, taps[2]!];
  try {
    const projection = computeHomography(fronts, ordered);
    const field = tableCorners(profile);
    // The perspective horizon must stay outside the whole playing field,
    // including the part beyond the selected markings.
    const depth = field.map(({x, y}) => projection[6] * x + projection[7] * y + projection[8]);
    if (Math.min(...depth) <= 1e-3 * Math.max(...depth)) return null;
    const corners = field.map((p) => applyHomography(projection, p));
    return corners.every(({x, y}) => Number.isFinite(x) && Number.isFinite(y)) ? corners : null;
  } catch {
    return null;
  }
}

/** Table points matching `Calibration.rodEnds`. */
export function rodEndPoints(profile: TableProfile): Point[] {
  const first = profile.rods[0]!.x;
  const last = profile.rods[profile.rods.length - 1]!.x;
  return [
    {x: first, y: 0},
    {x: last, y: 0},
    {x: last, y: profile.width},
    {x: first, y: profile.width},
  ];
}

export function isComplete(calibration: Calibration | null): calibration is Calibration {
  return (
    !!calibration &&
    calibration.corners.length === 4 &&
    !!calibration.homeColor &&
    !!calibration.awayColor
  );
}

function rotate<T>(items: readonly T[], by: number): T[] {
  return items.map((_, i) => items[(i + by) % items.length]!);
}
