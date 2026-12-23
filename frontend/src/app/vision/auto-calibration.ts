import {swapSides, tableCorners, turnCorners, orderCorners, type Calibration} from './calibration';
import type {TableReading} from './ai-table';
import {luminance, sampleColor, type FrameData, type Rgb} from './color';
import {TableProjection} from './frame-analyzer';
import {findRodEnds, floorCorners, rodAlignment} from './rod-calibration';
import {
  distance,
  computeHomography,
  applyHomography,
  convexHull,
  insideConvexPolygon,
  type Point,
} from './geometry';
import type {Team, TableProfile} from './table';

/** The picture is searched on a grid about this many cells wide. */
const GRID_WIDTH = 200;
/** Pixels this close to the field colour (RGB distance) belong to the field. */
const FIELD_TOLERANCE = 35;
/** Rods, lines and figures across the field are bridged by growing the field this far (cells). */
const CLOSE_CELLS = 3;
/** Thin field-coloured fringes (rod edges, shadows) are cut off by shrinking this far first (cells). */
const OPEN_CELLS = 2;
/** Sample across the rod (mm), including the visible body either side of dark metal. */
const CHEST_OFFSETS = [-24, -16, 0, 16, 24];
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
const WIDE_EDGE_SEARCH = [0.068, 0.025];
/** Weak accidental stripe matches in a cut or crop should not fix the camera. */
const MIN_ROD_ALIGNMENT = 19;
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
const MAX_CORNER_SHIFT = 0.1;
/** On average a vision model misses the rod ends by less than this (share of the frame width). */
const MAX_READING_ERROR = 0.06;

/**
 * Finds the four field corners in frame pixels, or null. Assumes the pitch covers the middle
 * of the image. With a profile, returns table order and checks the centre circle for occlusion.
 */
export function findFieldCorners(frame: FrameData, profile?: TableProfile): Point[] | null {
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
      if (fieldDistance(r, g, b, field) <= FIELD_TOLERANCE) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  // Remove sparse reflections before bridging the rods on low-contrast fields.
  const open =
    mutedGreen(field) || field.g - field.r > 15 ? dilate(erode(mask, gw, gh, 1), gw, gh, 1) : mask;
  const closed = erode(dilate(open, gw, gh, CLOSE_CELLS), gw, gh, CLOSE_CELLS);
  const opened = dilate(erode(closed, gw, gh, OPEN_CELLS), gw, gh, OPEN_CELLS);
  let region = componentAt(opened, gw, gw >> 1, gh >> 1);
  // A large centre logo can leave a hole right where the search starts.
  for (const x of [0.4, 0.6]) {
    region ??= componentAt(opened, gw, Math.floor(gw * x), gh >> 1);
  }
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
  return outlineField(frame, quad, field, profile);
}

/** Moves a rough outline onto the edges of the field. Same result as `findFieldCorners`. */
function outlineField(
  frame: FrameData,
  quad: Point[],
  field: Rgb,
  profile?: TableProfile,
): Point[] | null {
  let refined = quad;
  for (const search of mutedGreen(field) ? EDGE_SEARCH : WIDE_EDGE_SEARCH) {
    refined = refineCorners(frame, refined, field, search * frame.width) ?? refined;
  }
  const result = farFrom(refined, quad, MAX_CORNER_SHIFT * Math.hypot(frame.width, frame.height))
    ? quad
    : refined;
  if (!profile) return result;
  let ordered = orderCorners(result, 1);
  if (!mutedGreen(field) && field.g - field.b > 15 && field.g >= field.r - 5) {
    ordered = alignEnds(frame, ordered, field);
  }
  const sides = sideBoundaries(frame, ordered);
  if (sides !== ordered) return sides;
  // From behind a goal foreshortening can make the goal lines look longer than the sides.
  return (
    extrapolateHiddenGoal(frame, profile, ordered, field) ??
    extrapolateHiddenGoal(frame, profile, turnCorners(ordered), field) ??
    ordered
  );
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
    const whites: Point[] = [];
    for (let k = 0; k < EDGE_SAMPLES; k++) {
      const t = EDGE_MARGIN + ((1 - 2 * EDGE_MARGIN) * k) / (EDGE_SAMPLES - 1);
      const at = {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
      const white = mutedGreen(field) ? brightEdge(frame, at, normal, field, search) : null;
      if (white) whites.push(white);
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
      fitLine(whites, EDGE_SAMPLES * MIN_EDGE_SHARE) ??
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

/** On a muted pitch with white boundary lines, find a peak backed by darker turf. */
function brightEdge(
  frame: FrameData,
  at: Point,
  n: Point,
  field: Rgb,
  search: number,
): Point | null {
  let best = field.g + 36;
  let p = null;
  for (let i = search; i >= -search; i -= EDGE_STEP) {
    const c = sampleRgb(frame, at.x + n.x * i, at.y + n.y * i);
    if (!c || !isMetalOrWhite(c.r, c.g, c.b)) continue;
    const value = luminance(c.r, c.g, c.b);
    if (value <= best) continue;
    const inside = i - Math.max(2, frame.width * 0.006);
    const inner = sampleRgb(frame, at.x + n.x * inside, at.y + n.y * inside);
    if (!inner || inner.g < inner.r || luminance(inner.r, inner.g, inner.b) > value - 30) continue;
    best = value;
    p = {x: at.x + n.x * i, y: at.y + n.y * i};
  }
  return p;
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
): {offset: number; underRod: boolean} | null {
  const run = Math.round(EDGE_RUN / EDGE_STEP);
  const distances: number[] = [];
  for (let s = search; s >= -search; s -= EDGE_STEP) {
    const c = sampleRgb(frame, at.x + normal.x * s, at.y + normal.y * s);
    distances.push(c ? fieldDistance(c.r, c.g, c.b, field) : Infinity);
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

/** If even the near keeper appears beyond the visible green, the near
 * cabinet covers part of the pitch. Recover at least the room occupied by
 * the keeper and one shaft diameter for parallax, then refit the rods. */
function behindKeeper(profile: TableProfile, corners: Point[], ends: Point[], homeNear: boolean) {
  const floor = tableCorners(profile);
  const field = computeHomography(corners, floor);
  const left = homeNear ? 0 : 1;
  const right = homeNear ? 3 : 2;
  const near = (applyHomography(field, ends[left]!).x + applyHomography(field, ends[right]!).x) / 2;
  const gap = homeNear ? near : profile.length - near;
  if (gap >= 0 || gap < -profile.length * 0.05) return null;
  const image = computeHomography(floor, corners);
  const keeper = homeNear ? profile.rods[0]!.x : profile.length - profile.rods.at(-1)!.x;
  const shift = keeper + profile.rodDiameter - gap;
  for (const i of [left, right]) {
    floor[i]!.x += homeNear ? -shift : shift;
  }
  return floor.map((p) => applyHomography(image, p));
}

/** A regularly spaced set of shafts can match one whole row out of phase
 * when a rail looks like a shaft. In overhead views the goalkeeper should
 * be near its own wall, allowing two shaft heights for parallax. */
function misplacedKeeper(
  frame: FrameData,
  profile: TableProfile,
  corners: Point[],
  ends: Point[],
): boolean {
  const pixels = ({x, y}: Point) => ({x: x * frame.width, y: y * frame.height});
  const field = corners.map(pixels);
  const length = (distance(field[0]!, field[1]!) + distance(field[2]!, field[3]!)) / 2;
  const width = (distance(field[0]!, field[3]!) + distance(field[1]!, field[2]!)) / 2;
  if (length / width < (0.65 * profile.length) / profile.width) return false;
  const margin = (profile.rods[0]!.x + 2 * profile.rodHeight) / profile.length;
  return ends.some((p, i) => distance(pixels(p), field[i]!) > length * margin);
}

function visible(points: Point[]) {
  return points.every(({x, y}) => x >= 0 && x <= 1 && y >= 0 && y <= 1);
}

/**
 * Calibrates a frame automatically when the pitch, rods and both teams are identifiable.
 * The rod layout is the same from both ends, so a home side guessed the wrong way round only
 * swaps the team names, not the lines.
 */
export function autoCalibrate(frame: FrameData, profile: TableProfile): Calibration | null {
  const found = findFieldCorners(frame, profile);
  return found && fitTable(frame, profile, found);
}

/**
 * Calibrates from the points a vision model read. They are some 10 to 40 px off in a 1280 px wide
 * picture, far too much for a calibration, but close enough to snap to the edges of the field. The
 * outline found without the model, the snapped points and the raw ones all compete; the best match
 * with the shafts wins. The shafts do not show a shift along themselves, so at a similar match an
 * outline from edges is worth more. Snapped to edges far from the model's rod ends, it is not.
 */
export function calibrateReading(
  frame: FrameData,
  profile: TableProfile,
  {field, rodEnds, sideways, figures, ball}: TableReading,
): Calibration | null {
  const pixels = (p: Point) => ({x: p.x * frame.width, y: p.y * frame.height});
  // Table order runs counter-clockwise on screen and starts with a long side.
  const table = ([tl, tr, br, bl]: readonly Point[]) =>
    (sideways ? [bl!, br!, tr!, tl!] : [tl!, bl!, br!, tr!]).map(pixels);
  const seen = [field, rodEnds].filter((q) => q !== null).map(table);
  const starts = [{start: findFieldCorners(frame, profile), trust: 1}];
  for (const quad of seen) {
    const color = medianColor(sampleInside(frame, quad, (r, g, b) => luminance(r, g, b) < 200));
    starts.push({start: color && outlineField(frame, quad, color, profile), trust: 0.95});
    starts.push({start: quad, trust: 0.9});
  }
  const [first, second] = (figures ?? []).map(pixels).map((p) => sampleRgb(frame, p.x, p.y));
  let best: Calibration | null = null;
  let contrast = 0;
  for (const {start, trust} of starts) {
    try {
      // The local outline may start at the other goal. Keep the one the reading calls the first.
      const turned = start && seen[0] && meanDistance(start, seen[0]) > meanDistance(swapSides(start), seen[0]);
      const corners = start && turned ? swapSides(start) : start;
      const colors = first && second ? {home: first, away: second} : null;
      const fit = corners && fitTable(frame, profile, corners, colors);
      const ends = fit?.rodEnds;
      if (
        !ends ||
        (trust < 1 &&
          rodEnds &&
          meanDistance(ends.map(pixels), table(rodEnds)) > MAX_READING_ERROR * frame.width)
      )
        continue;
      const value = trust * rodAlignment(frame, profile, ends);
      if (value > contrast) [best, contrast] = [fit, value];
    } catch {
      // Points on one line or crossed over give no projection.
    }
  }
  const spot = ball && pixels(ball);
  const color = spot && sampleColor(frame, spot.x, spot.y, 1);
  return best && color && isTintedBall(color, best) ? {...best, ballColor: color} : best;
}

/**
 * Yellow, orange and pink balls. The tracker looks for a white one by itself; a wrong colour would
 * make it miss the ball, so a yellowish white, the pitch and the kits do not count.
 */
function isTintedBall(color: Rgb, {homeColor, awayColor}: Calibration): boolean {
  const {r, g, b} = color;
  return (
    r > 110 &&
    r > g - 10 &&
    b < 0.57 * r &&
    [homeColor, awayColor].every((kit) => !kit || rgbDistance(r, g, b, kit) > 60)
  );
}

function meanDistance(a: readonly Point[], b: readonly Point[]): number {
  return a.reduce((sum, p, i) => sum + distance(p, b[i]!), 0) / a.length;
}

/**
 * Fits the rods to the field corners (frame pixels, table order) and reads the team colours, or
 * takes the `known` ones if the two kits are too much alike for that.
 */
function fitTable(
  frame: FrameData,
  profile: TableProfile,
  found: Point[],
  known: Record<Team, Rgb> | null = null,
): Calibration | null {
  const normalized = found.map((p) => ({x: p.x / frame.width, y: p.y / frame.height}));
  if (!visible(normalized)) return null;
  const first = distance(found[0]!, found[3]!);
  const last = distance(found[1]!, found[2]!);
  for (let corners of [normalized, turnCorners(normalized)]) {
    // Without a coherent rod pattern there may be a hand over the field. Let the next
    // frame retry instead of storing a spurious angle and colours for the whole video.
    let rodEnds = findRodEnds(frame, profile, corners);
    if (!rodEnds || rodAlignment(frame, profile, rodEnds) < MIN_ROD_ALIGNMENT) continue;
    if (corners === normalized && Math.max(first, last) > 1.1 * Math.min(first, last)) {
      const extended = behindKeeper(profile, corners, rodEnds, first > last);
      if (extended && visible(extended)) {
        const ends = findRodEnds(frame, profile, extended);
        if (ends && rodAlignment(frame, profile, ends) >= MIN_ROD_ALIGNMENT) {
          corners = extended;
          rodEnds = ends;
        }
      }
    }
    if (misplacedKeeper(frame, profile, corners, rodEnds)) continue;
    corners = floorCorners(profile, corners, rodEnds, frame.width / frame.height);
    const colors = findTeamColors(frame, profile, {corners, rodEnds}) ?? known;
    if (colors) return {corners, rodEnds, homeColor: colors.home, awayColor: colors.away};
  }
  return null;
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

  // Reserve the wider sample for low contrast. At saturated pitches the
  // exposed wall behind each goalie can dominate the team's colour votes.
  const muted = mutedGreen(field);
  const offsets = muted ? CHEST_OFFSETS : [-16, -8, 0, 8, 16];
  const warmLight = field.g - field.b > 30 && field.g - field.r < 18;
  const samples: Record<Team, KitSample[]> = {home: [], away: []};
  for (const rod of profile.rods) {
    if (rod.role === 'goalie' && !muted) continue;
    for (let y = profile.width * WALL_MARGIN; y <= profile.width * (1 - WALL_MARGIN); y += 3) {
      for (const dx of offsets) {
        const p = projection.toImageAtHeight({x: rod.x + dx, y}, profile.rodHeight);
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) {
          continue;
        }
        const i = (py * frame.width + px) * 4;
        const [r, g, b] = [frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!];
        if (
          !isMetalOrWhite(r, g, b) &&
          rgbDistance(r, g, b, field) > FIGURE_CONTRAST &&
          fieldDistance(r, g, b, field) > FIELD_TOLERANCE &&
          Math.min(r, g, b) < 165 &&
          !(warmLight && g > b + 20 && g - b < 100 && Math.abs(r - g) < 45)
        ) {
          samples[rod.team].push({r, g, b, rod: rod.index});
        }
      }
    }
  }
  const home = dominantOf(samples.home, samples.away, field);
  const away = dominantOf(samples.away, samples.home, field);
  if (!home || !away) {
    return null;
  }
  return rgbDistance(home.r, home.g, home.b, away) >= MIN_TEAM_CONTRAST ? {home, away} : null;
}

function mutedGreen(ref: Rgb): boolean {
  return ref.g - Math.max(ref.r, ref.b) >= 4 && ref.g - Math.min(ref.r, ref.b) <= 30;
}

/** Accept illumination gradients on grey-green pitches while excluding grey or warm walls. */
function fieldDistance(r: number, g: number, b: number, ref: Rgb): number {
  if (mutedGreen(ref)) {
    const d = g - ref.g;
    if (g <= Math.max(r + 1, b + 3)) return 60;
    return Math.hypot(r - ref.r - d, b - ref.b - d, 0.7 * d);
  }
  // Olive pitches under warm lighting keep nearly constant chroma. Vivid
  // green turf also loses saturation under bright overhead reflections.
  if (ref.g - Math.min(ref.r, ref.b) >= 30 && ref.g > ref.r - 5 && ref.g >= ref.b + 5) {
    const d = g - ref.g;
    if (ref.g - ref.r < 15) {
      if (g < r - 4 || g < b + 12) return 60;
      return Math.hypot(r - ref.r - d, b - ref.b - d, 0.4 * d);
    }
    if (g < r + 5 || g < b + 5 || g - Math.min(r, b) < 9) return 60;
    const dr = r - ref.r - d;
    const db = b - ref.b - d;
    return Math.hypot(dr - 0.7 * db, db - 0.7 * dr, 0.3 * dr, 0.38 * d);
  }
  return rgbDistance(r, g, b, ref);
}

function rgbDistance(r: number, g: number, b: number, ref: Rgb): number {
  return Math.hypot(r - ref.r, g - ref.g, b - ref.b);
}

/** Most frequent colour (in coarse bins) in the middle third of the picture, averaged. */
function dominantColor(
  pixel: (gx: number, gy: number) => [number, number, number],
  gw: number,
  gh: number,
): Rgb {
  const bins = new Map<number, {count: number; r: number; g: number; b: number}>();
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

type KitSample = Rgb & {rod: number};

/**
 * Subtract colours shared by both teams (shafts, background and shadows) per bin. Pool
 * neighbours to allow for shading, favouring saturated colours and strongly contrasting kits.
 */
function dominantOf(colors: KitSample[], other: KitSample[], field: Rgb): Rgb | null {
  // Space out the 16 bins per channel so a neighbour cannot wrap to the next channel.
  const votes = new Map<number, KitSample[]>();
  const opposition = new Map<number, number>();
  const key = (r: number, g: number, b: number) => r * 1024 + g * 32 + b;
  const bin = (c: Rgb) => key(c.r >> 4, c.g >> 4, c.b >> 4);
  for (const c of other) opposition.set(bin(c), (opposition.get(bin(c)) ?? 0) + 1);
  for (const c of colors) {
    const k = bin(c);
    if (!votes.has(k)) votes.set(k, []);
    votes.get(k)!.push(c);
  }
  let bestScore = 0;
  let best: Rgb | null = null;
  for (const k of votes.keys()) {
    const near: KitSample[] = [];
    const rods = new Set<number>();
    for (let dr = -1; dr <= 1; dr++) {
      for (let dg = -1; dg <= 1; dg++) {
        for (let db = -1; db <= 1; db++) {
          const i = k + key(dr, dg, db);
          const samples = votes.get(i);
          if (samples && samples.length > (opposition.get(i) ?? 0)) {
            for (const sample of samples) rods.add(sample.rod);
            near.push(...samples.slice(opposition.get(i) ?? 0));
          }
        }
      }
    }
    // A hand, ball or reflective grip on one row cannot define a team.
    const support = rods.size;
    if (support < 2) continue;
    const c = medianColor(near);
    if (!c) continue;
    const chroma = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
    // When the same colour appears in light and shade, prefer the illuminated kit.
    const light = Math.max(0, luminance(c.r, c.g, c.b) - luminance(field.r, field.g, field.b));
    const score =
      near.length *
      support *
      (1 + Math.min(1, light / 60)) *
      (1 + Math.min(3.0, (chroma / 45) ** 2));
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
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

/**
 * A near goal wall can hide the actual edge. The centre circle locates the halfway point even
 * with no visible halfway line. Keep the farther goal line fixed and extrapolate the nearer one
 * along both sidelines. Return null if the marking cannot confirm this orientation.
 */
function extrapolateHiddenGoal(
  frame: FrameData,
  profile: TableProfile,
  corners: Point[],
  field: Rgb,
): Point[] | null {
  const circle = profile.markings.find((m) => m.kind === 'circle');
  if (!circle) return null;
  const first = distance(corners[0]!, corners[3]!);
  const last = distance(corners[1]!, corners[2]!);
  if (Math.max(first, last) < 1.15 * Math.min(first, last)) return null;
  const ordered = first > last ? swapSides(corners) : corners;
  const h = computeHomography(tableCorners(profile), ordered);
  const {length: L, width: W} = profile;

  // Projective correction in table mm. This sends the centre to (L/2+dx, W/2+dy)
  // while keeping the far corners and both sidelines on their original image lines.
  function project(x: number, y: number, dx: number, dy: number): Point {
    const denominator = 1 + (4 * dy * (y - W / 2)) / (W * W);
    return applyHomography(h, {
      x: (x * (1 + (2 * dx) / L)) / denominator,
      y: (y * (1 + (2 * dy) / W)) / denominator,
    });
  }

  const fieldLum = luminance(field.r, field.g, field.b);
  function white(p: Point): number {
    const c = sampleRgb(frame, p.x, p.y);
    if (!c || !isMetalOrWhite(c.r, c.g, c.b)) return 0;
    const contrast = luminance(c.r, c.g, c.b) - fieldLum;
    return Math.max(0, Math.min(1, (contrast - 16) / 45));
  }

  // Contrast against both sides of the printed line rejects broad reflections.
  const around = Array.from({length: 84}, (_, i) => ({
    x: Math.cos((i * Math.PI) / 42),
    y: Math.sin((i * Math.PI) / 42),
  }));
  function ringScore(dx: number, dy: number, r: number, stride: number): number {
    let score = 0;
    for (let i = 0; i < around.length; i += stride) {
      const v = around[i]!;
      const at = (d: number) => white(project(L / 2 + d * v.x, W / 2 + d * v.y, dx, dy));
      score += at(r) - 0.5 * (at(r - 15) + at(r + 15));
    }
    return (score * stride) / around.length;
  }

  // The actual radius can differ a little from the configured one. Coarse search in
  // 8 mm steps, then 2 mm with three times as many samples around the best ring.
  function scan(
    x: [number, number],
    y: [number, number],
    radius: [number, number],
    step: number,
    stride: number,
  ) {
    let best = {score: 0, dx: 0, dy: 0, r: 0};
    for (let dx = x[0]; dx <= x[1]; dx += step) {
      for (let dy = y[0]; dy <= y[1]; dy += step) {
        for (let r = radius[0]; r <= radius[1]; r += step) {
          const score = ringScore(dx, dy, r, stride);
          if (score > best.score) best = {score, dx, dy, r};
        }
      }
    }
    return best;
  }
  const {dx, dy, r} = scan(
    [-24, 80],
    [-32, 32],
    [Math.round(circle.radius * 0.85), circle.radius * 1.25],
    8,
    3,
  );
  if (!r) return null;
  const best = scan([dx - 6, dx + 6], [dy - 6, dy + 6], [r - 6, r + 6], 2, 1);
  if (best.score < 0.35) return null;
  if (Math.hypot(best.dx, best.dy) < 3) return corners;
  const result = tableCorners(profile).map((p) => project(p.x, p.y, best.dx, best.dy));
  return first > last ? swapSides(result) : result;
}

/** A partially covered goal edge may snap to a shaft or to a printed
 * marking. Recover its normal from the family of visible parallel rods.
 * The two ends must be almost parallel, otherwise perspective dominates. */
function alignEnds(frame: FrameData, corners: Point[], field: Rgb): Point[] {
  const [ul, ll, lr, ur] = corners as [Point, Point, Point, Point];
  const across1 = lineThrough(ul, ur),
    across2 = lineThrough(ll, lr);
  if (!across1 || !across2) return corners;
  const {x: ax, y: ay} = across1.direction;
  const {x: bx, y: by} = across2.direction;
  if (ax * bx + ay * by < 0.98) return corners;
  const center = {x: (ul.x + ll.x + lr.x + ur.x) / 4, y: (ul.y + ll.y + lr.y + ur.y) / 4};
  const width = (distance(ul, ur) + distance(ll, lr)) * 0.5;
  const height = (distance(ul, ll) + distance(ur, lr)) * 0.5;
  const theta = Math.atan2(ay + by, ax + bx);
  let angle = theta,
    max = 0;
  // At the slope of a shaft, pixels across it rise and fall together.
  for (let k = -15; k <= 15; k++) {
    const a = theta + k / width,
      c = Math.cos(a),
      s = Math.sin(a);
    let total = 0,
      previous = 0;
    for (let i = -Math.floor(height * 0.45); i < height * 0.45; i++) {
      let row = 0;
      for (let j = -28; j <= 28; j++) {
        const d = (j * width) / 60;
        const x = Math.floor(center.x + d * c - i * s),
          y = Math.floor(center.y + d * s + i * c);
        if (x >= 0 && y >= 0 && x < frame.width && y < frame.height) {
          row += frame.data[4 * (y * frame.width + x) + 1]!;
        }
      }
      if (previous) total += (row - previous) ** 2;
      previous = row;
    }
    if (total > max) {
      max = total;
      angle = a;
    }
  }
  const along = {x: Math.cos(angle), y: Math.sin(angle)};
  // Choose the line where many points switch from non-field to field in
  // the inward direction. White print inside the field has turf on both sides.
  const bound = (from: Point, to: Point, sign: number) => {
    const mid = {x: (from.x + to.x) / 2, y: (from.y + to.y) / 2};
    const normal = {x: -along.y * sign, y: along.x * sign};
    let best = mid,
      count = 0;
    const steps = Math.ceil(height * 0.065);
    for (let i = -steps; i <= steps; i++) {
      let vote = 0;
      const p = {x: mid.x + i * normal.x, y: mid.y + i * normal.y};
      for (let j = -20; j <= 20; j++) {
        const x = p.x + (j / 50) * width * along.x,
          y = p.y + (j / 50) * width * along.y;
        for (const offset of [-4, -2, 2, 4]) {
          const a = sampleRgb(frame, x + offset * normal.x, y + offset * normal.y);
          if (a && fieldDistance(a.r, a.g, a.b, field) <= FIELD_TOLERANCE) {
            vote += Math.sign(offset);
          }
        }
      }
      if (vote > count) {
        count = vote;
        best = p;
      }
    }
    return {point: best, direction: along};
  };
  const top = bound(ul, ur, +1),
    bottom = bound(ll, lr, -1);
  const left = lineThrough(ul, ll),
    right = lineThrough(ur, lr);
  if (!left || !right) return corners;
  const corrected = [
    intersect(left, top),
    intersect(left, bottom),
    intersect(right, bottom),
    intersect(right, top),
  ];
  return corrected.every((p) => p !== null) ? corrected : corners;
}

/**
 * A green outline can end on either side of the actual wall. White pitch
 * aprons have a dark seam with another white face beyond. Reflected turf
 * on a wall produces a gradual increase in saturation towards the field.
 * Measure strips parallel to both sidelines and require agreement.
 */
function sideBoundaries(frame: FrameData, corners: Point[]): Point[] | null {
  const [ul, ll, lr, ur] = corners as [Point, Point, Point, Point];
  const move = (a: Point, b: Point, t: number) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const border = (a: Point, b: Point, c: Point, d: Point) => {
    // Half-percent steps across the field. The median ignores the shafts.
    function median(index: number, value: (c: Rgb) => number): number {
      const u = move(a, c, index / 200);
      const v = move(b, d, index / 200);
      const values = [];
      for (let j = 1; j < 56; j++) {
        const p = move(u, v, j / 56);
        const color = sampleRgb(frame, p.x, p.y);
        values.push(color ? value(color) : 0);
      }
      return values.sort((a, b) => a - b)[27]!;
    }
    const white = (c: Rgb) => Math.min(c.r, c.g, c.b);
    if (median(-10, white) > 150) {
      const light = Array.from({length: 31}, (_, i) => median(-i, white));
      let best = 0;
      for (let i = 8; i < 26; i++) {
        const adjacent = Math.min(light[i - 5]!, light[i + 5]!);
        if (adjacent < 185 || adjacent - light[i]! < 15) continue;
        if (!best || light[best]! > light[i]!) best = i;
      }
      // The seam has a finite width. Take its inner edge.
      if (best) return -(best - 1) / 200;
    }
    const green = (c: Rgb) => c.g - c.r;
    const field = median(12, green);
    if (field < 25 || median(0, green) > field / 3) return 0;
    for (let i = 1; i <= 7; i++) {
      if (median(i, green) > field * 0.55) return i / 200;
    }
    return 0;
  };
  const left = border(ul, ll, ur, lr);
  const right = border(ur, lr, ul, ll);
  // A wide white margin detected only on one side leaves the opposite
  // wall unverified. A different frame may expose that seam.
  if ((left < 0 || right < 0) && (left * right <= 0 || Math.abs(left - right) > 0.03)) return null;
  if (left * right <= 0 || Math.abs(left - right) > 0.03) return corners;
  return [move(ul, ur, left), move(ll, lr, left), move(lr, ll, right), move(ur, ul, right)];
}
