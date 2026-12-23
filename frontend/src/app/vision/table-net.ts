import type {TableReading} from './ai-table';
import {calibrateReading, findTeamColors} from './auto-calibration';
import {isComplete, swapSides, type Calibration} from './calibration';
import {colorDistance, sampleColor, type FrameData, type Rgb} from './color';
import {pitchColor, TableProjection} from './frame-analyzer';
import {
  applyHomography,
  computeHomography,
  distance,
  solveLinearSystem,
  type Mat3,
  type Point,
} from './geometry';
import type {TableProfile} from './table';

/** Size of the picture the network was trained with, see `docs/tischmodell.md`. */
export const NET_SIZE = {width: 320, height: 192};
/** One cell of a heatmap covers this many pixels of the input. */
const STRIDE = 4;
const [MAP_WIDTH, MAP_HEIGHT] = [NET_SIZE.width / STRIDE, NET_SIZE.height / STRIDE];
/** Four field corners, both ends of the eight rods and one chest per team. */
const MAPS = 22;
/** Corners and rod ends; the chests are not part of the rigid table. */
const POINTS = 20;
/** The numbers behind "this point is not in the picture" for every map. */
const [TABLE, SIDEWAYS] = [MAPS, MAPS + 1];
/** A point is read from the cells this close to the brightest one. */
const PEAK_RADIUS = 3;

/** A point counts as seen from this confidence. */
const SEEN = 0.25;
const MIN_CHEST = 0.08;
/** The whole table is in the picture if at least this many of its 20 points were seen. */
const MIN_SEEN = 16;
/** Usual error of a rod end and of a corner (share of the picture width). */
const [ROD_ERROR, CORNER_ERROR] = [0.004, 0.008];
/** Rod ends further from the common plane are left out. */
const ROD_OUTLIER = 0.012;
/** The points agree with one rigid table if they miss it by less than this on average. */
export const MAX_DISAGREEMENT = 10 / 1280;
/** Usual distance of the optical centre from the middle of the picture. */
const CENTRE_ERROR = 0.03;
/** Residuals beyond this multiple of the usual error count less. */
const HUBER = 1.5;
/** Focal lengths to start from (picture widths). */
const FOCAL_STARTS = [0.6, 1.1, 2, 4];

export interface NetOutput {
  heat: Float32Array;
  num: Float32Array;
}
export type TableNet = (input: Float32Array) => Promise<NetOutput>;

/** What the network says about a picture. Without a calibration, `state` tells why. */
export type Located =
  | {state: 'found'; calibration: Calibration}
  /** No table, only a part of one, or its points do not fit together. */
  | {state: 'none' | 'partial' | 'unclear'};

/** Scales a picture down by averaging the covered area. Red, green and blue in turn. */
export function shrink(frame: FrameData, width: number, height: number): Float32Array {
  const spans = (from: number, to: number) =>
    Array.from({length: to}, (_, i) => {
      const [start, end] = [(i * from) / to, ((i + 1) * from) / to];
      const cells: [index: number, weight: number][] = [];
      for (let k = Math.floor(start); k < end - 1e-9; k++)
        cells.push([k, ((Math.min(end, k + 1) - Math.max(start, k)) * to) / from]);
      return cells;
    });
  const rows = spans(frame.height, height);
  const columns = spans(frame.width, width);
  const result = new Float32Array(width * height * 3);
  const line = new Float32Array(frame.width * 3);
  rows.forEach((row, y) => {
    line.fill(0);
    for (const [k, weight] of row)
      for (let x = 0, i = k * frame.width * 4, o = 0; x < frame.width; x++, i += 4, o += 3) {
        line[o]! += frame.data[i]! * weight;
        line[o + 1]! += frame.data[i + 1]! * weight;
        line[o + 2]! += frame.data[i + 2]! * weight;
      }
    columns.forEach((column, x) => {
      const o = (y * width + x) * 3;
      for (const [k, weight] of column)
        for (let c = 0; c < 3; c++) result[o + c]! += line[k * 3 + c]! * weight;
    });
  });
  return result;
}

/** Size of the picture within the input. It fills the top left, the rest stays black. */
function fitted({width, height}: {width: number; height: number}) {
  const scale = Math.min(NET_SIZE.width / width, NET_SIZE.height / height);
  return {width: Math.round(width * scale), height: Math.round(height * scale)};
}

export function netInput(frame: FrameData): Float32Array {
  const {width, height} = fitted(frame);
  const small = shrink(frame, width, height);
  const plane = NET_SIZE.width * NET_SIZE.height;
  const input = new Float32Array(3 * plane);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++)
        input[c * plane + y * NET_SIZE.width + x] = small[(y * width + x) * 3 + c]!;
  return input;
}

const probability = (logit: number) => 1 / (1 + Math.exp(-logit));

/** Point (input pixels) and confidence of every heatmap. */
function peaks({heat, num}: NetOutput): {p: Point; seen: number}[] {
  const cells = MAP_WIDTH * MAP_HEIGHT;
  return Array.from({length: MAPS}, (_, map) => {
    const scores = heat.subarray(map * cells, (map + 1) * cells);
    let best = 0;
    for (let i = 1; i < cells; i++) if (scores[i]! > scores[best]!) best = i;
    const top = Math.max(scores[best]!, num[map]!);
    let total = Math.exp(num[map]! - top);
    const [cx, cy] = [best % MAP_WIDTH, Math.floor(best / MAP_WIDTH)];
    let [sum, x, y] = [0, 0, 0];
    for (let i = 0; i < cells; i++) {
      const weight = Math.exp(scores[i]! - top);
      total += weight;
      const [px, py] = [i % MAP_WIDTH, Math.floor(i / MAP_WIDTH)];
      if (Math.abs(px - cx) > PEAK_RADIUS || Math.abs(py - cy) > PEAK_RADIUS) continue;
      sum += weight;
      x += weight * (px + 0.5);
      y += weight * (py + 0.5);
    }
    return {p: {x: (x / sum) * STRIDE, y: (y / sum) * STRIDE}, seen: sum / total};
  });
}

type Vec3 = [number, number, number];
/** Rotation (columns), position, logarithm of the focal length and shift of the optical centre. */
interface Pose {
  axes: [Vec3, Vec3, Vec3];
  at: Vec3;
  zoom: number;
  shift: Point;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};

/** The 20 points on the table in metres, from its middle at rod height, in the order of the maps. */
function tablePoints(profile: TableProfile, sideways: boolean): Vec3[] {
  const [length, width, height] = [profile.length, profile.width, profile.rodHeight];
  // x runs away from the goal shown at the top (or left), y from left to right (or downwards).
  // Seen that way a table lying sideways is a mirror image, so its floor is on the other side.
  const floor = sideways ? height : -height;
  const point = (x: number, y: number, z: number): Vec3 => [
    (x - length / 2) / 1000,
    (y - width / 2) / 1000,
    z / 1000,
  ];
  const [tl, first, last, second] = [
    point(0, 0, floor),
    point(0, width, floor),
    point(length, width, floor),
    point(length, 0, floor),
  ];
  return [
    ...(sideways ? [tl, second, last, first] : [tl, first, last, second]),
    ...profile.rods.flatMap((rod) => [point(rod.x, 0, 0), point(rod.x, width, 0)]),
  ];
}

function project({axes: [a, b, c], at, zoom, shift}: Pose, [x, y, z]: Vec3, centre: Point): Point {
  const along = (k: 0 | 1 | 2) => a[k] * x + b[k] * y + c[k] * z + at[k];
  const scale = Math.exp(zoom) / along(2);
  return {x: along(0) * scale + centre.x + shift.x, y: along(1) * scale + centre.y + shift.y};
}

/** Moves the pose by small steps: three turns, position, zoom and optical centre. */
function moved({axes, at, zoom, shift}: Pose, d: readonly number[]): Pose {
  const angle = Math.hypot(d[0]!, d[1]!, d[2]!);
  const turn = (v: Vec3): Vec3 => {
    if (angle < 1e-12) return v;
    const axis: Vec3 = [d[0]! / angle, d[1]! / angle, d[2]! / angle];
    const [side, along] = [cross(axis, v), axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]];
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    return v.map((x, k) => x * cos + side[k]! * sin + axis[k]! * along * (1 - cos)) as Vec3;
  };
  return {
    axes: [turn(axes[0]), turn(axes[1]), turn(axes[2])],
    at: [at[0] + d[3]!, at[1] + d[4]!, at[2] + d[5]!],
    zoom: zoom + d[6]!,
    shift: {x: shift.x + d[7]!, y: shift.y + d[8]!},
  };
}

/** The plane of the rods that most rod ends agree on, from every pair of rods. */
function rodPlane(table: readonly Vec3[], seen: readonly {p: Point; ok: boolean}[]) {
  let best: {plane: Mat3; error: number; inliers: number[]} | null = null;
  const whole = (i: number) => seen[i]!.ok && seen[i + 1]!.ok;
  for (let a = 4; a < POINTS - 2; a += 2)
    for (let b = a + 2; b < POINTS; b += 2) {
      if (!whole(a) || !whole(b)) continue;
      const four = [a, a + 1, b + 1, b];
      try {
        const plane = computeHomography(
          four.map((i) => ({x: table[i]![0], y: table[i]![1]})),
          four.map((i) => seen[i]!.p),
        );
        const inliers: number[] = [];
        let error = 0;
        for (let i = 4; i < POINTS; i++) {
          if (!seen[i]!.ok) continue;
          const miss = distance(
            applyHomography(plane, {x: table[i]![0], y: table[i]![1]}),
            seen[i]!.p,
          );
          error += Math.min(miss, ROD_OUTLIER);
          if (miss < ROD_OUTLIER) inliers.push(i);
        }
        if (!best || error < best.error) best = {plane, error, inliers};
      } catch {
        // Four points on one line.
      }
    }
  return best;
}

/** Pose of a camera with this focal length that shows the plane z = 0 like `plane`. */
function poseOf(plane: Mat3, focal: number, centre: Point): Pose | null {
  const column = (k: number): Vec3 => [
    (plane[k]! - centre.x * plane[k + 6]!) / focal,
    (plane[k + 3]! - centre.y * plane[k + 6]!) / focal,
    plane[k + 6]!,
  ];
  const [a, b, c] = [column(0), column(1), column(2)];
  const scale = (c[2] < 0 ? -2 : 2) / (Math.hypot(...a) + Math.hypot(...b));
  const x = unit(a.map((v) => v * scale) as Vec3);
  const z = unit(cross(x, b.map((v) => v * scale) as Vec3));
  const at = c.map((v) => v * scale) as Vec3;
  return at[2] > 0 && z.every(Number.isFinite)
    ? {axes: [x, cross(z, x), z], at, zoom: Math.log(focal), shift: {x: 0, y: 0}}
    : null;
}

/**
 * Lays one rigid table through all points, so no single one can bend the field: field and rods
 * share a camera. Points are measured in picture widths. Null if too few rods were seen. `onRods`
 * are the same points from the rods alone, for a picture without a sensible common camera.
 */
export function rigidTable(
  profile: TableProfile,
  seen: readonly {p: Point; seen: number}[],
  sideways: boolean,
  aspect: number,
): {points: Point[]; disagreement: number; onRods: Point[]} | null {
  const table = tablePoints(profile, sideways);
  const centre = {x: 0.5, y: 0.5 / aspect};
  const marks = seen.slice(0, POINTS).map(({p, seen}) => ({p, ok: seen > SEEN}));
  const rods = rodPlane(table, marks);
  if (!rods || rods.inliers.length < 6) return null;
  const used = [...[0, 1, 2, 3].filter((i) => marks[i]!.ok), ...rods.inliers];

  const residuals = (pose: Pose): number[] => {
    const all = used.flatMap((i) => {
      const at = project(pose, table[i]!, centre);
      const error = i < 4 ? CORNER_ERROR : ROD_ERROR;
      const [x, y] = [(at.x - marks[i]!.p.x) / error, (at.y - marks[i]!.p.y) / error];
      const size = Math.hypot(x, y);
      const weight = size > HUBER ? Math.sqrt(HUBER * (2 * size - HUBER)) / size : 1;
      return [x * weight, y * weight];
    });
    // Hardly any lens is centred exactly, but none is far off. Focal lengths vary a lot.
    all.push(pose.shift.x / CENTRE_ERROR, pose.shift.y / CENTRE_ERROR, pose.zoom - Math.log(1.3));
    return all;
  };
  const cost = (values: readonly number[]) => values.reduce((sum, v) => sum + v * v, 0);

  let best: {pose: Pose; cost: number} | null = null;
  for (const focal of FOCAL_STARTS) {
    let pose = poseOf(rods.plane, focal, centre);
    if (!pose) continue;
    let errors = residuals(pose);
    let damping = 1e-2;
    // Levenberg-Marquardt with numeric derivatives.
    for (let round = 0; round < 25 && damping < 1e6; ) {
      const slopes = Array.from({length: 9}, (_, k) => {
        const step = k > 2 && k < 6 ? 1e-4 : 1e-6;
        const ahead = residuals(moved(pose!, Array.from({length: 9}, (_, j) => (j === k ? step : 0))));
        return ahead.map((v, i) => (v - errors[i]!) / step);
      });
      const normal = slopes.map((a) => slopes.map((b) => a.reduce((sum, v, i) => sum + v * b[i]!, 0)));
      const right = slopes.map((a) => -a.reduce((sum, v, i) => sum + v * errors[i]!, 0));
      const before = cost(errors);
      let gain = 0;
      while (!gain && damping < 1e6) {
        const damped = normal.map((row, i) =>
          row.map((v, j) => (i === j ? v * (1 + damping) + 1e-12 : v)),
        );
        const next = moved(pose, solveLinearSystem(damped, right));
        const after = residuals(next);
        if (cost(after) < before) {
          gain = before - cost(after);
          [pose, errors] = [next, after];
          damping = Math.max(damping / 5, 1e-7);
        } else damping *= 6;
      }
      round = gain < 1e-4 * before ? Infinity : round + 1;
    }
    if (!best || cost(errors) < best.cost) best = {pose, cost: cost(errors)};
  }
  if (!best) return null;
  const points = table.map((p) => project(best.pose, p, centre));
  const misses = marks.flatMap(({p, ok}, i) => (ok ? [distance(p, points[i]!)] : []));
  return {
    points,
    disagreement: misses.reduce((sum, v) => sum + v, 0) / misses.length,
    onRods: table.map(([x, y]) => applyHomography(rods.plane, {x, y})),
  };
}

/** Table order of four points given as top left, top right, bottom right and bottom left. */
const tableOrder = (sideways: boolean) => (sideways ? [3, 2, 1, 0] : [0, 3, 2, 1]);

/** Reads the answer of the network. All points are normalised to the picture (0..1). */
export function readTable(
  output: NetOutput,
  frame: {width: number; height: number},
  profile: TableProfile,
):
  | {state: 'none' | 'partial'}
  | {state: 'found' | 'unclear'; corners: Point[]; rodEnds: Point[]; reading: TableReading} {
  if (probability(output.num[TABLE]!) < 0.5) return {state: 'none'};
  const sideways = probability(output.num[SIDEWAYS]!) > 0.5;
  const size = fitted(frame);
  const aspect = size.width / size.height;
  const seen = peaks(output).map(({p, seen}) => ({p: {x: p.x / size.width, y: p.y / size.width}, seen}));
  const fit = rigidTable(profile, seen, sideways, aspect);
  const normal = (p: Point): Point => ({x: p.x, y: p.y * aspect});
  const points = fit?.points.map(normal);
  if (
    !points?.every(({x, y}) => x >= 0 && x <= 1 && y >= 0 && y <= 1) ||
    seen.slice(0, POINTS).filter((s) => s.seen > SEEN).length < MIN_SEEN
  )
    return {state: 'partial'};
  const last = POINTS - 2;
  // First and last rod in the order of the corners.
  const goalies = sideways ? [4, last, last + 1, 5] : [4, 5, last + 1, last];
  const quad = (indices: number[], from: readonly Point[]) =>
    indices.map((i) => from[i]!) as [Point, Point, Point, Point];
  const raw = seen.map((s) => normal(s.p));
  const [first, second] = [raw[POINTS]!, raw[POINTS + 1]!];
  const reading: TableReading = {
    brand: 'other',
    sideways,
    field: quad([0, 1, 2, 3], raw),
    rodEnds: quad(goalies, fit!.onRods.map(normal)),
    figures: Math.min(seen[POINTS]!.seen, seen[POINTS + 1]!.seen) > MIN_CHEST ? [first, second] : null,
    ball: null,
  };
  const order = tableOrder(sideways);
  return {
    state: fit!.disagreement <= MAX_DISAGREEMENT ? 'found' : 'unclear',
    corners: order.map((i) => points[i]!),
    rodEnds: order.map((i) => points[goalies[i]!]!),
    reading,
  };
}

/** Turns a calibration of the same match so that its home goal is the one of `base`. */
export function facingLike(base: Calibration | null, calibration: Calibration): Calibration {
  const {homeColor: home, awayColor: away} = calibration;
  if (!base?.homeColor || !base.awayColor || !home || !away) return calibration;
  const difference = (a: Rgb, b: Rgb) => colorDistance(a.r, a.g, a.b, b);
  const kept = difference(home, base.homeColor) + difference(away, base.awayColor);
  const turned = difference(home, base.awayColor) + difference(away, base.homeColor);
  if (kept <= turned) return calibration;
  return {
    ...calibration,
    corners: swapSides(calibration.corners),
    rodEnds: calibration.rodEnds && swapSides(calibration.rodEnds),
    homeColor: away,
    awayColor: home,
  };
}

/**
 * Finds the table in a picture of any camera. `base` is the calibration of another camera at the
 * same table: it decides which goal is the home goal and helps out with colours.
 */
export async function locateTable(
  net: TableNet,
  frame: FrameData,
  profile: TableProfile,
  base: Calibration | null = null,
): Promise<Located> {
  const table = readTable(await net(netInput(frame)), frame, profile);
  if (!('reading' in table)) return {state: table.state};
  const {corners, rodEnds, reading} = table;
  let calibration: Calibration | null;
  if (table.state === 'unclear') calibration = calibrateReading(frame, profile, reading);
  else {
    const chests = reading.figures?.map(({x, y}) =>
      sampleColor(frame, x * frame.width, y * frame.height, 1),
    );
    const colors = findTeamColors(frame, profile, {corners, rodEnds});
    const home = colors?.home ?? base?.homeColor ?? chests?.[0] ?? undefined;
    const away = colors?.away ?? base?.awayColor ?? chests?.[1] ?? undefined;
    calibration = {corners, rodEnds, homeColor: home, awayColor: away};
  }
  if (!isComplete(calibration)) return {state: 'unclear'};
  const projection = new TableProjection(profile, calibration, frame.width, frame.height);
  return {
    state: 'found',
    calibration: facingLike(base, {
      ...calibration,
      ballColor: base?.ballColor ?? calibration.ballColor,
      surfaceColor: pitchColor(frame, profile, projection) ?? undefined,
    }),
  };
}
