import {rodEndPoints, tableCorners} from './calibration';
import {luminance, type FrameData} from './color';
import {applyHomography, computeHomography, type Mat3, type Point} from './geometry';
import type {TableProfile} from './table';

/** Rods are searched this far from where they would be seen at field level (mm). */
const SEARCH = 110;
const COARSE_STEP = 5;
const FINE_STEP = 1;
/** Points sampled along a candidate line. */
const SAMPLES = 90;
/** Share of the rod length sampled beyond each side wall, where no field line can be mistaken for it. */
const OUTSIDE = 0.15;
/** Rod metal: this much brighter than the field, and grey. */
const ROD_CONTRAST = 30;
const ROD_SPREAD = 60;
/** A rod must show along at least this share of the field width; figures hide the rest. */
const MIN_ALONG = 0.25;
const MIN_RODS = 4;
/** Grid for the vertical vanishing point, in frame sizes around the frame. */
const VANISHING_RANGE = {x: [-1, 2], y: [-3, 4]} as const;
const VANISHING_STEPS = 60;
/**
 * Rod lines say little about movement along the rods, so a vanishing point near the image centre
 * – where it lies for a camera from above – is preferred: one a frame size away must fit the
 * rods this many pixels better.
 */
const CENTRE_WEIGHT = 2;

type Vec3 = [number, number, number];

/**
 * Where the goalie rods enter the side walls, found in the frame: the rod ends of a calibration,
 * which otherwise have to be tapped. With the field corners known, a camera is described by one
 * more thing: how points move in the image when they rise from the field to rod height – towards
 * or away from the vertical vanishing point. The rods are searched as bright grey lines (also
 * beyond the side walls, so field lines are not mistaken for them), and the vanishing point and
 * height scale that put all rods onto their lines are fitted. Null if too few rods are found.
 *
 * @param corners field corners of the calibration, normalised to the frame
 * @returns rod ends normalised to the frame, in the order of `rodEndPoints`
 */
export function findRodEnds(
  frame: FrameData,
  profile: TableProfile,
  corners: readonly Point[],
): Point[] | null {
  const scale = (p: Point) => ({x: p.x * frame.width, y: p.y * frame.height});
  const field = computeHomography(tableCorners(profile), corners.map(scale));
  const fieldLum = fieldLuminance(frame, profile, field);
  if (fieldLum === null) {
    return null;
  }

  const lines: { x: number; line: Vec3 }[] = [];
  for (const rod of profile.rods) {
    const line = findRodLine(frame, profile, field, rod.x, fieldLum);
    if (line) {
      lines.push({x: rod.x, line});
    }
  }
  if (lines.length < MIN_RODS) {
    return null;
  }

  const h = profile.rodHeight;
  const centre = {x: frame.width / 2, y: frame.height / 2};
  const size = Math.max(frame.width, frame.height);
  let best: { cost: number; p3: Vec3 } | null = null;
  for (let i = 0; i <= VANISHING_STEPS; i++) {
    for (let j = 0; j <= VANISHING_STEPS; j++) {
      const vanishing = {
        x: frame.width * lerp(VANISHING_RANGE.x, i / VANISHING_STEPS),
        y: frame.height * lerp(VANISHING_RANGE.y, j / VANISHING_STEPS),
      };
      const fit = fitHeightScale(lines, field, profile.width, h, vanishing);
      if (!fit) {
        continue;
      }
      const offCentre = Math.hypot(vanishing.x - centre.x, vanishing.y - centre.y) / size;
      const cost = fit.rms + CENTRE_WEIGHT * offCentre;
      if (!best || cost < best.cost) {
        best = {cost, p3: fit.p3};
      }
    }
  }
  if (!best) {
    return null;
  }
  const p3 = best.p3;
  return rodEndPoints(profile).map((p) => {
    const q = add(project(field, p), scaled(p3, h));
    return {x: q[0] / q[2] / frame.width, y: q[1] / q[2] / frame.height};
  });
}

/**
 * The image line of the rod at table x `rodX`: the brightest grey line between candidates that
 * run from near its field-level position at one side wall to near it at the other.
 */
function findRodLine(
  frame: FrameData,
  profile: TableProfile,
  field: Mat3,
  rodX: number,
  fieldLum: number,
): Vec3 | null {
  const W = profile.width;
  const score = (d0: number, d1: number) => {
    const a = applyHomography(field, {x: rodX + d0, y: 0});
    const b = applyHomography(field, {x: rodX + d1, y: W});
    let along = 0;
    let alongCount = 0;
    let outside = 0;
    let outsideCount = 0;
    for (let k = 0; k <= SAMPLES; k++) {
      const t = -OUTSIDE + ((1 + 2 * OUTSIDE) * k) / SAMPLES;
      const x = Math.round(a.x + (b.x - a.x) * t);
      const y = Math.round(a.y + (b.y - a.y) * t);
      if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) {
        continue;
      }
      const metal = isRodMetal(frame, x, y, fieldLum) ? 1 : 0;
      if (t >= 0 && t <= 1) {
        along += metal;
        alongCount++;
      }
      else {
        outside += metal;
        outsideCount++;
      }
    }
    const alongShare = alongCount > 0 ? along / alongCount : 0;
    return {
      alongShare,
      value: alongShare + (outsideCount > 0 ? outside / outsideCount : 0),
    };
  };

  let best = {d0: 0, d1: 0, ...score(0, 0)};
  const search = (from0: number, from1: number, range: number, step: number) => {
    for (let d0 = from0 - range; d0 <= from0 + range; d0 += step) {
      for (let d1 = from1 - range; d1 <= from1 + range; d1 += step) {
        const s = score(d0, d1);
        if (s.value > best.value) {
          best = {d0, d1, ...s};
        }
      }
    }
  };
  search(0, 0, SEARCH, COARSE_STEP);
  search(best.d0, best.d1, COARSE_STEP, FINE_STEP);
  if (best.alongShare < MIN_ALONG) {
    return null;
  }
  const a = applyHomography(field, {x: rodX + best.d0, y: 0});
  const b = applyHomography(field, {x: rodX + best.d1, y: W});
  return lineThrough(a, b);
}

/**
 * For a vanishing point V, the scale s with which points at rod height h appear at
 * field·[x y 1] + h·s·[V 1] that puts the rod ends best onto the found lines (least squares,
 * in pixels), and how far off they still are.
 */
function fitHeightScale(
  lines: { x: number; line: Vec3 }[],
  field: Mat3,
  width: number,
  h: number,
  vanishing: Point,
): { p3: Vec3; rms: number } | null {
  const direction: Vec3 = [vanishing.x, vanishing.y, 1];
  // Each rod end gives one equation  a·s = r  (distance to the rod line as a function of s).
  const rows: { a: number; r: number }[] = [];
  for (const {x, line} of lines) {
    for (const y of [0, width]) {
      const q = project(field, {x, y});
      rows.push({a: (h * dot(line, direction)) / q[2], r: -dot(line, q) / q[2]});
    }
  }
  const aa = rows.reduce((sum, row) => sum + row.a * row.a, 0);
  if (aa < 1e-12) {
    return null;
  }
  const s = rows.reduce((sum, row) => sum + row.a * row.r, 0) / aa;
  const rms = Math.sqrt(rows.reduce((sum, row) => sum + (row.a * s - row.r) ** 2, 0) / rows.length);
  return {p3: scaled(direction, s), rms};
}

/** Median brightness of the field between the rods. */
function fieldLuminance(frame: FrameData, profile: TableProfile, field: Mat3): number | null {
  const values: number[] = [];
  const rods = profile.rods;
  for (let i = 0; i < rods.length - 1; i++) {
    const x = rods[i]!.x + (rods[i + 1]!.x - rods[i]!.x) * 0.4;
    for (let y = 60; y < profile.width; y += 70) {
      const p = applyHomography(field, {x, y});
      const px = Math.round(p.x);
      const py = Math.round(p.y);
      if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) {
        continue;
      }
      const k = (py * frame.width + px) * 4;
      values.push(luminance(frame.data[k]!, frame.data[k + 1]!, frame.data[k + 2]!));
    }
  }
  if (values.length === 0) {
    return null;
  }
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

function isRodMetal(frame: FrameData, x: number, y: number, fieldLum: number): boolean {
  const k = (y * frame.width + x) * 4;
  const r = frame.data[k]!;
  const g = frame.data[k + 1]!;
  const b = frame.data[k + 2]!;
  return (
    luminance(r, g, b) >= fieldLum + ROD_CONTRAST &&
    Math.max(r, g, b) - Math.min(r, g, b) <= ROD_SPREAD
  );
}

/** Homogeneous image point of a table point at field level (not divided by w). */
function project(m: Mat3, p: Point): Vec3 {
  return [
    m[0] * p.x + m[1] * p.y + m[2],
    m[3] * p.x + m[4] * p.y + m[5],
    m[6] * p.x + m[7] * p.y + m[8],
  ];
}

/** Line through two image points, scaled so that its value is the distance in pixels. */
function lineThrough(a: Point, b: Point): Vec3 {
  const line: Vec3 = [a.y - b.y, b.x - a.x, a.x * b.y - b.x * a.y];
  const n = Math.hypot(line[0], line[1]);
  return [line[0] / n, line[1] / n, line[2] / n];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scaled(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function lerp([from, to]: readonly [number, number], t: number): number {
  return from + (to - from) * t;
}
