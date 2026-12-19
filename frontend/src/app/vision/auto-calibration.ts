import {orderCorners, type Calibration} from './calibration';
import {luminance, type FrameData, type Rgb} from './color';
import {TableProjection} from './frame-analyzer';
import {findRodEnds} from './rod-calibration';
import {convexHull, insideConvexPolygon, type Point} from './geometry';
import type {Team, TableProfile} from './table';

/** The picture is searched on a grid about this many cells wide. */
const GRID_WIDTH = 200;
/** Pixels this close to the field colour (RGB distance) belong to the field. */
const FIELD_TOLERANCE = 35;
/** Rods, lines and figures across the field are bridged by growing the field this far (cells). */
const CLOSE_CELLS = 3;
/** Thin field-coloured fringes (rod edges, shadows) are cut off by shrinking this far first (cells). */
const OPEN_CELLS = 2;
/**
 * Colour samples across the rod axis, within the rod's width (mm): on a figure they hit its body,
 * elsewhere the rod metal, which is left out. Further out, at the rod's edges, the blend of metal
 * and field outnumbers the figures, seen from above.
 */
const CHEST_OFFSETS = [-5, 0, 5];
/** Near the side walls a camera at an angle sees the wall instead of the figures (share of width). */
const WALL_MARGIN = 0.15;
/** Two team colours closer than this cannot be told apart (RGB distance). */
const MIN_TEAM_CONTRAST = 45;
/** A field smaller than this share of the picture is not trusted. */
const MIN_FIELD_SHARE = 0.12;
/** Figures differ at least this much from the field colour (RGB distance). */
const FIGURE_CONTRAST = 50;
const MIN_COLOR_SAMPLES = 20;
/** Places along each side where its edge is measured, between this share from either corner. */
const EDGE_SAMPLES = 48;
const EDGE_MARGIN = 0.12;
/** The edge is searched this far across the rough side, first wide, then close (share of the frame width). */
const EDGE_SEARCH = [0.045, 0.015];
/** Scan step across the edge (px). */
const EDGE_STEP = 0.5;
/** What lies this far outside a found edge tells whether a rod covers it (px). */
const ROD_PROBE = 1.5;
/** The field must go on this far inwards from the edge, so a white line or a rod is no edge (px). */
const EDGE_RUN = 3;
/** Edge points this close to a side's line belong to it; the others lie on rods, figures or the ball (px). */
const EDGE_INLIER = 1;
/** A side needs this share of its places on its line … */
const MIN_EDGE_SHARE = 0.35;
/** … or this share where the field ends at the wall rather than at a rod lying over the edge. */
const MIN_CLEAN_SHARE = 0.15;
/** A corner moves at most this far from the rough one (share of the frame diagonal). */
const MAX_CORNER_SHIFT = 0.06;

/**
 * Finds the four corners of the playing field (frame pixels) from its colour, or null. Assumes
 * the field fills the middle of the picture; the order of the corners is left to the caller.
 */
export function findFieldCorners(frame: FrameData): Point[] | null {
  const step = Math.max(1, Math.round(frame.width / GRID_WIDTH));
  const gw = Math.floor(frame.width / step);
  const gh = Math.floor(frame.height / step);
  const pixel = (gx: number, gy: number): [number, number, number] => {
    const i = (gy * step * frame.width + gx * step) * 4;
    return [frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!];
  };

  const field = dominantColor(pixel, gw, gh);
  const mask = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const [r, g, b] = pixel(gx, gy);
      if (rgbDistance(r, g, b, field) <= FIELD_TOLERANCE) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  // Closing bridges rods and lines, opening then removes thin fringes that touch the field.
  const closed = erode(dilate(mask, gw, gh, CLOSE_CELLS), gw, gh, CLOSE_CELLS);
  const opened = dilate(erode(closed, gw, gh, OPEN_CELLS), gw, gh, OPEN_CELLS);
  const region = componentAt(opened, gw, gw >> 1, gh >> 1);
  if (!region) {
    return null;
  }
  const points: Point[] = [];
  for (let i = 0; i < region.length; i++) {
    if (region[i]) {
      points.push({x: ((i % gw) + 0.5) * step, y: (Math.floor(i / gw) + 0.5) * step});
    }
  }
  const quad = simplify(convexHull(points), 4);
  if (quad.length !== 4 || area(quad) < MIN_FIELD_SHARE * frame.width * frame.height) {
    return null;
  }
  let refined = quad;
  for (const search of EDGE_SEARCH) {
    refined = refineCorners(frame, refined, field, search * frame.width) ?? refined;
  }
  return farFrom(refined, quad, MAX_CORNER_SHIFT * Math.hypot(frame.width, frame.height))
         ? quad
         : refined;
}

/**
 * The rough quad of the field outline gives corners on the coarse grid, cut off where a rod or the
 * wall hides them. Here every side becomes a line through the points where the field colour starts,
 * measured across the side in full resolution, and the corners are where those lines cross – also
 * when the corner itself is hidden. Where the field ends at the wall counts first; only where a rod
 * covers the whole edge, its border has to do. A side without any keeps its rough line.
 */
function refineCorners(
  frame: FrameData,
  quad: Point[],
  field: Rgb,
  search: number,
): Point[] | null {
  const centre = {
    x: quad.reduce((sum, p) => sum + p.x, 0) / 4,
    y: quad.reduce((sum, p) => sum + p.y, 0) / 4,
  };
  const lines: Line[] = [];
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let normal = {x: (a.y - b.y) / length, y: (b.x - a.x) / length};
    const mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
    if (normal.x * (mid.x - centre.x) + normal.y * (mid.y - centre.y) < 0) {
      normal = {x: -normal.x, y: -normal.y};
    }
    const points: Point[] = [];
    const clean: Point[] = [];
    for (let k = 0; k < EDGE_SAMPLES; k++) {
      const t = EDGE_MARGIN + ((1 - 2 * EDGE_MARGIN) * k) / (EDGE_SAMPLES - 1);
      const at = {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
      const edge = edgeOffset(frame, at, normal, field, search);
      if (!edge) {
        continue;
      }
      const point = {x: at.x + normal.x * edge.offset, y: at.y + normal.y * edge.offset};
      points.push(point);
      if (!edge.underRod) {
        clean.push(point);
      }
    }
    lines.push(
      fitLine(clean, EDGE_SAMPLES * MIN_CLEAN_SHARE) ??
      fitLine(points, EDGE_SAMPLES * MIN_EDGE_SHARE) ??
      lineThrough(a, b)!,
    );
  }
  const corners: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const corner = intersect(lines[(i + 3) % 4]!, lines[i]!);
    if (!corner) {
      return null;
    }
    corners.push(corner);
  }
  return corners;
}

/**
 * Where the field begins, coming from outside along `normal` (px from `at`, outwards positive):
 * the first place from which the field colour goes on for EDGE_RUN px, refined to where the colour
 * is halfway between field and outside – and whether a rod lies just outside, which may hide the
 * real edge. Null if there is none.
 */
function edgeOffset(
  frame: FrameData,
  at: Point,
  normal: Point,
  field: Rgb,
  search: number,
): { offset: number; underRod: boolean } | null {
  const run = Math.round(EDGE_RUN / EDGE_STEP);
  const distances: number[] = [];
  for (let s = search; s >= -search; s -= EDGE_STEP) {
    const c = sampleRgb(frame, at.x + normal.x * s, at.y + normal.y * s);
    distances.push(c ? rgbDistance(c.r, c.g, c.b, field) : Infinity);
  }
  for (let i = 1; i + run <= distances.length; i++) {
    if (distances[i - 1]! <= FIELD_TOLERANCE) {
      continue;
    }
    if (!distances.slice(i, i + run).every((d) => d <= FIELD_TOLERANCE)) {
      continue;
    }
    // Halfway between the field and what lies just outside it.
    const beyond = Math.max(...distances.slice(Math.max(0, i - run), i).filter(Number.isFinite));
    const half = Math.max(FIELD_TOLERANCE / 2, beyond / 2);
    let j = i;
    while (j > 0 && distances[j - 1]! <= half) {
      j--;
    }
    const before = distances[j - 1];
    const after = distances[j]!;
    const share =
      before === undefined || !Number.isFinite(before) ? 0 : (before - half) / (before - after);
    const offset = search - (j - 1 + share) * EDGE_STEP;
    const outside = sampleRgb(
      frame,
      at.x + normal.x * (offset + ROD_PROBE),
      at.y + normal.y * (offset + ROD_PROBE),
    );
    return {offset, underRod: !!outside && isMetalOrWhite(outside.r, outside.g, outside.b)};
  }
  return null;
}

/** Rod metal (and white lines or the ball): bright and grey. */
function isMetalOrWhite(r: number, g: number, b: number): boolean {
  return Math.max(r, g, b) - Math.min(r, g, b) < 30 && luminance(r, g, b) > 90;
}

/** A line as a point on it and a unit direction. */
interface Line {
  point: Point;
  direction: Point;
}

/**
 * The line through most points (within EDGE_INLIER), refitted to those points by least squares.
 * Null with fewer than `minInliers` on it.
 */
function fitLine(points: Point[], minInliers: number): Line | null {
  let best: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const candidate = lineThrough(points[i]!, points[j]!);
      if (!candidate) {
        continue;
      }
      const inliers = points.filter((p) => distanceTo(candidate, p) <= EDGE_INLIER);
      if (inliers.length > best.length) {
        best = inliers;
      }
    }
  }
  if (best.length < minInliers) {
    return null;
  }
  // Principal axis of the inliers.
  const mean = {
    x: best.reduce((sum, p) => sum + p.x, 0) / best.length,
    y: best.reduce((sum, p) => sum + p.y, 0) / best.length,
  };
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of best) {
    sxx += (p.x - mean.x) ** 2;
    sxy += (p.x - mean.x) * (p.y - mean.y);
    syy += (p.y - mean.y) ** 2;
  }
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2;
  return {point: mean, direction: {x: Math.cos(angle), y: Math.sin(angle)}};
}

function lineThrough(a: Point, b: Point): Line | null {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return length < 1e-6
         ? null
         : {point: a, direction: {x: (b.x - a.x) / length, y: (b.y - a.y) / length}};
}

function distanceTo(line: Line, p: Point): number {
  return Math.abs(
    (p.x - line.point.x) * line.direction.y - (p.y - line.point.y) * line.direction.x,
  );
}

function intersect(l: Line, m: Line): Point | null {
  const cross = l.direction.x * m.direction.y - l.direction.y * m.direction.x;
  if (Math.abs(cross) < 1e-6) {
    return null;
  }
  const dx = m.point.x - l.point.x;
  const dy = m.point.y - l.point.y;
  const t = (dx * m.direction.y - dy * m.direction.x) / cross;
  return {x: l.point.x + l.direction.x * t, y: l.point.y + l.direction.y * t};
}

/** Some corner of `quad` lies farther than `limit` from the corresponding one of `rough`. */
function farFrom(quad: Point[], rough: Point[], limit: number): boolean {
  return quad.some((p, i) => Math.hypot(p.x - rough[i]!.x, p.y - rough[i]!.y) > limit);
}

/** Colour at a point between pixels (pixel k covers k … k + 1), or null outside the frame. */
function sampleRgb(frame: FrameData, x: number, y: number): Rgb | null {
  const x0 = Math.floor(x - 0.5);
  const y0 = Math.floor(y - 0.5);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= frame.width || y0 + 1 >= frame.height) {
    return null;
  }
  const fx = x - 0.5 - x0;
  const fy = y - 0.5 - y0;
  const channel = (c: number) => {
    const at = (px: number, py: number) => frame.data[(py * frame.width + px) * 4 + c]!;
    const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
    const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
  return {r: channel(0), g: channel(1), b: channel(2)};
}

/**
 * Complete calibration of a frame without any tap: field corners, orientation as for tapped
 * corners, rod ends (if the rods are found), team colours and the white ball. Null if the field or the team colours are not found.
 * The rod layout is the same from both ends, so a home side guessed the wrong way round only
 * swaps the team names, not the lines.
 */
export function autoCalibrate(frame: FrameData, profile: TableProfile): Calibration | null {
  const found = findFieldCorners(frame);
  if (!found) {
    return null;
  }
  const corners = orderCorners(
    found.map((p) => ({x: p.x / frame.width, y: p.y / frame.height})),
    frame.width / frame.height,
  );
  // The rod ends make figures and rod masks fit the picture, especially from an angle.
  const rodEnds = findRodEnds(frame, profile, corners) ?? undefined;
  const colors = findTeamColors(frame, profile, {corners, rodEnds});
  return colors ? {corners, rodEnds, homeColor: colors.home, awayColor: colors.away} : null;
}

/**
 * Team colours from what stands on the rods: pixels along each rod that are neither field, rod
 * metal nor white, per team. Needs the corners (and orientation) of the calibration.
 */
export function findTeamColors(
  frame: FrameData,
  profile: TableProfile,
  calibration: Calibration,
): Record<Team, Rgb> | null {
  const projection = new TableProjection(profile, calibration, frame.width, frame.height);
  const outline = [
    {x: 0, y: 0},
    {x: profile.length, y: 0},
    {x: profile.length, y: profile.width},
    {x: 0, y: profile.width},
  ].map((p) => projection.toImage(p));
  const field = medianColor(sampleInside(frame, outline, (r, g, b) => luminance(r, g, b) < 200));
  if (!field) {
    return null;
  }

  const samples: Record<Team, Rgb[]> = {home: [], away: []};
  for (const rod of profile.rods) {
    for (let y = profile.width * WALL_MARGIN; y <= profile.width * (1 - WALL_MARGIN); y += 3) {
      for (const dx of CHEST_OFFSETS) {
        const p = projection.toImageAtHeight({x: rod.x + dx, y}, profile.rodHeight);
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) {
          continue;
        }
        const i = (py * frame.width + px) * 4;
        const [r, g, b] = [frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!];
        if (!isMetalOrWhite(r, g, b) && rgbDistance(r, g, b, field) > FIGURE_CONTRAST) {
          samples[rod.team].push({r, g, b});
        }
      }
    }
  }
  const home = dominantOf(samples.home);
  const away = dominantOf(samples.away);
  if (!home || !away) {
    return null;
  }
  return rgbDistance(home.r, home.g, home.b, away) >= MIN_TEAM_CONTRAST ? {home, away} : null;
}

/**
 * Plain RGB distance. Unlike `colorDistance` it weighs brightness fully: the blue-green field is
 * so unsaturated that by hue alone it would match a dark floor or black figures.
 */
function rgbDistance(r: number, g: number, b: number, ref: Rgb): number {
  return Math.hypot(r - ref.r, g - ref.g, b - ref.b);
}

/** Most frequent colour (in coarse bins) in the middle third of the picture, averaged. */
function dominantColor(
  pixel: (gx: number, gy: number) => [number, number, number],
  gw: number,
  gh: number,
): Rgb {
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (let gy = Math.floor(gh / 3); gy < (2 * gh) / 3; gy++) {
    for (let gx = Math.floor(gw / 3); gx < (2 * gw) / 3; gx++) {
      const [r, g, b] = pixel(gx, gy);
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bin = bins.get(key) ?? {count: 0, r: 0, g: 0, b: 0};
      bin.count++;
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bins.set(key, bin);
    }
  }
  const best = [...bins.values()].reduce((a, b) => (b.count > a.count ? b : a));
  return {r: best.r / best.count, g: best.g / best.count, b: best.b / best.count};
}

/** Shrinks the mask: a cell stays only if its whole neighbourhood is set. */
function erode(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const inverted = mask.map((v) => (v ? 0 : 1));
  return dilate(inverted, w, h, radius).map((v) => (v ? 0 : 1));
}

function dilate(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) {
        continue;
      }
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) {
            out[ny * w + nx] = 1;
          }
        }
      }
    }
  }
  return out;
}

/** 4-connected component of the mask around (x, y), or null if that cell is not set. */
function componentAt(mask: Uint8Array, w: number, x: number, y: number): Uint8Array | null {
  const start = y * w + x;
  if (!mask[start]) {
    return null;
  }
  const region = new Uint8Array(mask.length);
  const stack = [start];
  region[start] = 1;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const cx = i % w;
    for (const n of [i - 1, i + 1, i - w, i + w]) {
      if (n < 0 || n >= mask.length || region[n] || !mask[n]) {
        continue;
      }
      if ((n === i - 1 && cx === 0) || (n === i + 1 && cx === w - 1)) {
        continue;
      }
      region[n] = 1;
      stack.push(n);
    }
  }
  return region;
}

/** Removes the vertex that adds the least area until `count` remain (Visvalingam). */
function simplify(polygon: Point[], count: number): Point[] {
  const points = [...polygon];
  while (points.length > count) {
    let weakest = 0;
    let smallest = Infinity;
    points.forEach((p, i) => {
      const a = points[(i + points.length - 1) % points.length]!;
      const b = points[(i + 1) % points.length]!;
      const triangle = Math.abs((b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)) / 2;
      if (triangle < smallest) {
        smallest = triangle;
        weakest = i;
      }
    });
    points.splice(weakest, 1);
  }
  return points;
}

function area(polygon: Point[]): number {
  let sum = 0;
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

function sampleInside(
  frame: FrameData,
  polygon: Point[],
  accept: (r: number, g: number, b: number) => boolean,
): Rgb[] {
  const colors: Rgb[] = [];
  const step = Math.max(2, Math.round(frame.width / 120));
  for (let y = 0; y < frame.height; y += step) {
    for (let x = 0; x < frame.width; x += step) {
      if (!insideConvexPolygon(polygon, {x, y})) {
        continue;
      }
      const i = (y * frame.width + x) * 4;
      const [r, g, b] = [frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!];
      if (accept(r, g, b)) {
        colors.push({r, g, b});
      }
    }
  }
  return colors;
}

/**
 * Mean of the most frequent colour: the figures, not the odd wall or shadow pixel. Colours are
 * counted in coarse bins together with the neighbouring bins, so a figure colour that shading
 * spreads over several bins still outnumbers a darker one that falls into a single bin.
 */
function dominantOf(colors: Rgb[]): Rgb | null {
  if (colors.length < MIN_COLOR_SAMPLES) {
    return null;
  }
  const key = (r: number, g: number, b: number) => (r << 6) | (g << 3) | b;
  const bins = new Map<number, Rgb[]>();
  for (const c of colors) {
    const k = key(c.r >> 5, c.g >> 5, c.b >> 5);
    bins.set(k, [...(bins.get(k) ?? []), c]);
  }
  let best: Rgb[] = [];
  for (const k of bins.keys()) {
    const [r, g, b] = [k >> 6, (k >> 3) & 7, k & 7];
    const near: Rgb[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dg = -1; dg <= 1; dg++) {
        for (let db = -1; db <= 1; db++) {
          const [nr, ng, nb] = [r + dr, g + dg, b + db];
          if (Math.min(nr, ng, nb) < 0 || Math.max(nr, ng, nb) > 7) {
            continue;
          }
          near.push(...(bins.get(key(nr, ng, nb)) ?? []));
        }
      }
    }
    if (near.length > best.length) {
      best = near;
    }
  }
  const mean = (pick: (c: Rgb) => number) =>
    best.reduce((sum, c) => sum + pick(c), 0) / best.length;
  return {r: mean((c) => c.r), g: mean((c) => c.g), b: mean((c) => c.b)};
}

function medianColor(colors: Rgb[]): Rgb | null {
  if (colors.length < MIN_COLOR_SAMPLES) {
    return null;
  }
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  return {
    r: median(colors.map((c) => c.r)),
    g: median(colors.map((c) => c.g)),
    b: median(colors.map((c) => c.b)),
  };
}
