import type {Rgb} from './color';
import {distance, type Point} from './geometry';
import type {TableProfile} from './table';

/**
 * All image points are normalised to the video frame (0..1 on both axes),
 * so the calibration survives changes of processing or display resolution.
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
  /** Defaults to "white" detection when not set. */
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
