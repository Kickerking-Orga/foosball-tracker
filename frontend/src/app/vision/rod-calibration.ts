import {rodEndPoints, tableCorners} from './calibration';
import {luminance, type FrameData} from './color';
import {
  applyHomography,
  cameraOver,
  computeHomography,
  distance,
  planeCamera,
  projectFrom,
  solveLinearSystem,
  type Mat3,
  type Point,
} from './geometry';
import type {TableProfile} from './table';

/** Search range and grid step along the field (mm). */
const SEARCH = 220;
const STEP = 2;
const SAMPLES = 90;
/** Include metal beyond the walls to distinguish rods from printed lines. */
const OUTSIDE = 0.15;
/** Do not infer the rod plane from just one or two bright field markings. */
const MIN_RODS = 4;
const MIN_CONTRAST = 9;

/**
 * The field and rods lie on parallel planes. Seen from camera position (X,Y,Z), a rod point
 * (x,y,h) projects to the same pixel as (x+k(x-X), y+k(y-Y), 0), where k=h/(Z-h).
 * So in rectified field coordinates all rods share one scale and shift, even at a steep angle.
 * Fit those from the pattern of rods together, not eight independent brightness maxima.
 * Both input field corners and output goalie rod ends are normalised to the video frame.
 */
export function findRodEnds(
  frame: FrameData,
  profile: TableProfile,
  corners: readonly Point[],
): Point[] | null {
  const scale = (p: Point) => ({x: p.x * frame.width, y: p.y * frame.height});
  const field = computeHomography(tableCorners(profile), corners.map(scale));
  const evidence = rodContrast(frame, profile, field);
  const {length, width, rods} = profile;
  const support = (x: number) => evidence[Math.round((SEARCH + x) / STEP)] ?? 0;
  let best = {score: 0, shift: 0, extra: 0};
  // Keep the search slightly wider than the physically expected magnification to allow
  // a few percent error on the estimated field outline.
  for (let shift = -SEARCH; shift <= SEARCH; shift += STEP) {
    for (let delta = -0.04 * length; delta <= 0.2 * length; delta += STEP) {
      const extra = delta / length;
      let score = 0;
      for (const rod of rods) {
        score += support(rod.x * (1 + extra) + shift);
      }
      if (score > best.score) best = {score, shift, extra};
    }
  }
  const along = (x: number) => x * (1 + best.extra) + best.shift;
  const baseline = evidence.reduce((a, b) => a + b, 0) / evidence.length;
  const threshold = Math.max(MIN_CONTRAST, baseline * 1.6);
  if (rods.filter((r) => support(along(r.x)) >= threshold).length < MIN_RODS) return null;
  // Shaft spacing constrains the lengthwise scale. Its error can be large if a
  // wall hides the field ends. Use the independent camera height for the
  // transverse scale when the two estimates disagree by more than 3%.
  const {y: cameraY, z} = cameraPosition(frame, field, width);
  const fromHeight = profile.rodHeight / (z - profile.rodHeight);
  const extra =
    fromHeight > 0 && fromHeight <= 0.2 && Math.abs(fromHeight - best.extra) > 0.03
      ? fromHeight
      : best.extra;
  return rodEndPoints(profile).map(({x, y}) => {
    const q = applyHomography(field, {x: along(x), y: y + extra * (y - cameraY)});
    return {x: q.x / frame.width, y: q.y / frame.height};
  });
}

/** Chrome often reflects a dark room with just one bright glint. Count both dark and bright
 * stripes, requiring contrast on both sides so a wall or a cast shadow alone is not enough. */
function rodContrast(frame: FrameData, profile: TableProfile, field: Mat3): Float64Array {
  const evidence = new Float64Array(Math.ceil((profile.length + 2 * SEARCH) / STEP) + 1);
  function brightness(x: number, y: number): number {
    const p = applyHomography(field, {x, y});
    const px = Math.floor(p.x),
      py = Math.floor(p.y);
    if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) return NaN;
    const i = 4 * (py * frame.width + px);
    return luminance(frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!);
  }
  const offset = profile.rodDiameter * 1.35;
  for (let i = 0; i < evidence.length; i++) {
    const x = -SEARCH + i * STEP;
    let score = 0;
    for (let j = 0; j < SAMPLES; j++) {
      const y = profile.width * (((1 + 2 * OUTSIDE) * j) / (SAMPLES - 1) - OUTSIDE);
      const c = brightness(x, y);
      const a = brightness(x - offset, y) - c;
      const b = brightness(x + offset, y) - c;
      if (a * b > 0) score += Math.min(50, Math.abs(a), Math.abs(b));
    }
    evidence[i] = score / SAMPLES;
  }
  // Prefer a broad rod centre over a single noisy edge pixel.
  return evidence.map((s, i) => (2 * s + (evidence[i - 1] ?? 0) + (evidence[i + 1] ?? 0)) / 4);
}

/**
 * Rod lines alone cannot determine the camera position along the rods. Take it from the field.
 * For a nearly orthographic view or an implausible estimate use the table centre.
 */
function cameraPosition(frame: FrameData, field: Mat3, width: number) {
  const camera = planeCamera(field, frame.width, frame.height);
  if (!camera) return {y: width / 2, z: 0};
  const {y, z} = cameraOver(camera);
  return {y: Math.abs(y - width / 2) < 2 * width ? y : width / 2, z};
}

/** The visible edges of the field must confirm the camera this closely (share of the frame width). */
const FAR_EDGE_TOLERANCE = 0.012;
/** Closer than this (share of the frame width) the marked field already fits the rods. Marking
 * errors of up to one pixel in 960 stay below it. */
const SAME_CAMERA_TOLERANCE = 0.002;
/** The missing strip may be this much (mm) wider than the wall in front of it can cover. */
const HIDDEN_TOLERANCE = 12;

/**
 * Largest distance between the marked corners and a field parallel to the rods. Parallel planes
 * differ only by a shift along their common normal, whatever the optical centre. So a complete
 * field is recognised even in a cropped picture.
 */
function parallelError(rods: Mat3, field: readonly Point[], seen: readonly Point[]): number {
  const normal = [0, 0, 0].map(() => [0, 0, 0]);
  const right = [0, 0, 0];
  const base = field.map(({x, y}) =>
    [0, 3, 6].map((k) => rods[k]! * x + rods[k + 1]! * y + rods[k + 2]!),
  );
  base.forEach(([x, y, w], i) => {
    const {x: u, y: v} = seen[i]!;
    for (const [row, error] of [
      [[1, 0, -u], u * w! - x!],
      [[0, 1, -v], v * w! - y!],
    ] as const)
      for (let j = 0; j < 3; j++) {
        right[j]! += row[j]! * error;
        for (let k = 0; k < 3; k++) normal[j]![k]! += row[j]! * row[k]!;
      }
  });
  const [dx, dy, dw] = solveLinearSystem(normal, right);
  return Math.max(
    ...base.map(([x, y, w], i) =>
      distance({x: (x! + dx!) / (w! + dw!), y: (y! + dy!) / (w! + dw!)}, seen[i]!),
    ),
  );
}

/**
 * Seen at an angle, the cabinet wall nearest to the camera hides the foot of the field. The green
 * then seems to end too early, which shortens every standing figure and shifts the ball near that
 * wall. The rods lie above the walls, so they give the camera on their own. If the freely visible
 * far edges confirm that camera, take the hidden ones from it as well. If more of the field were
 * missing than the wall can cover, the rods do not fit this table.
 * All points are normalised to a frame with this aspect ratio.
 */
export function floorCorners(
  profile: TableProfile,
  corners: readonly Point[],
  rodEnds: readonly Point[] | undefined,
  aspect: number,
): Point[] {
  if (rodEnds?.length !== 4) return [...corners];
  const rods = computeHomography(
    rodEndPoints(profile),
    rodEnds.map((p) => ({x: p.x * aspect, y: p.y})),
  );
  const field = tableCorners(profile);
  const seen = corners.map((p) => ({x: p.x * aspect, y: p.y}));
  if (parallelError(rods, field, seen) < SAME_CAMERA_TOLERANCE * aspect) return [...corners];
  const camera = planeCamera(rods, aspect, 1);
  if (!camera) return [...corners];
  const image = (p: Point) => {
    const q = projectFrom(camera, p, -profile.rodHeight, aspect, 1);
    return {x: q.x / aspect, y: q.y};
  };
  const floor = field.map(image);
  const over = cameraOver(camera);
  const {length, width, rodHeight, cabinet} = profile;
  const shade = cabinet.wallHeight / (over.z + rodHeight - cabinet.wallHeight);
  const toTable = computeHomography(floor, field);
  let confirmed = shade > 0;
  const result = corners.map((corner, i) => {
    const edge = field[i]!;
    const marked = applyHomography(toTable, corner);
    // Where the corner belongs if only the edges next to the camera may end early.
    const expected = {...edge};
    for (const [axis, size] of [
      ['x', length],
      ['y', width],
    ] as const) {
      const inward = (at: number) => (edge[axis] > 0 ? size - at : at);
      const beyond = -inward(over[axis]);
      if (beyond <= 0) continue;
      expected[axis] = marked[axis];
      if (inward(marked[axis]) > beyond * shade + HIDDEN_TOLERANCE) confirmed = false;
    }
    const at = image(expected);
    if (Math.hypot(corner.x - at.x, (corner.y - at.y) / aspect) >= FAR_EDGE_TOLERANCE)
      confirmed = false;
    return expected.x === edge.x && expected.y === edge.y ? corner : floor[i]!;
  });
  return confirmed ? result : [...corners];
}

/** Check an older calibration against the actual shaft contrasts in the new frame. */
export function rodAlignment(
  frame: FrameData,
  profile: TableProfile,
  ends: readonly Point[],
): number {
  if (ends.length !== 4) return 0;
  const image = ends.map((p) => ({x: p.x * frame.width, y: p.y * frame.height}));
  const map = computeHomography(rodEndPoints(profile), image);
  const contrast = rodContrast(frame, profile, map);
  return (
    profile.rods.reduce((total, rod) => {
      const centre = Math.round((SEARCH + rod.x) / STEP);
      return total + Math.max(...contrast.slice(centre - 2, centre + 3));
    }, 0) / profile.rods.length
  );
}
