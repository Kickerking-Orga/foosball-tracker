import {rodEndPoints, tableCorners} from './calibration';
import {luminance, type FrameData} from './color';
import {applyHomography, computeHomography, type Mat3, type Point} from './geometry';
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
 * Rod lines alone cannot determine the camera position along the rods. Estimate it from the
 * homography assuming square pixels and a centred lens. After shifting the image origin to the
 * principal point and multiplying the last row by the focal length, the first two columns are
 * orthogonal and equally long. Solve both constraints for focal length squared in least squares.
 * For a nearly orthographic view or an implausible estimate use the table centre.
 */
function cameraPosition(frame: FrameData, field: Mat3, width: number) {
  const [a, b, c, d, e, f, g, h] = field;
  const perspective = g * g + h * h;
  if (perspective * width * width < 1e-5) return {y: width / 2, z: 0};
  const cx = frame.width / 2,
    cy = frame.height / 2;
  const ax = a - cx * g,
    ay = d - cy * g,
    bx = b - cx * h,
    by = e - cy * h;
  const aa = ax * ax + ay * ay,
    bb = bx * bx + by * by,
    ab = ax * bx + ay * by;
  const focal2 = ((bb - aa) * (g * g - h * h) - 4 * ab * g * h) / (perspective * perspective);
  if (focal2 <= 0) return {y: width / 2, z: 0};
  const scale2 = (aa + bb + focal2 * perspective) / 2;
  // Project the (negative) third column onto the unit table-width direction.
  const y = -(bx * (c - cx) + by * (f - cy) + focal2 * h) / scale2;
  const x = -(ax * (c - cx) + ay * (f - cy) + focal2 * g) / scale2;
  // The remaining component of the translation vector is normal to the field.
  const z = Math.sqrt(
    Math.max(0, ((c - cx) ** 2 + (f - cy) ** 2 + focal2) / scale2 - x * x - y * y),
  );
  return {y: Math.abs(y - width / 2) < 2 * width ? y : width / 2, z};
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
