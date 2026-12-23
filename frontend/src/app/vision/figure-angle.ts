import {colorDistance, isWhitish, luminance, type FrameData, type Rgb} from './color';
import {convexHull, distance, type Point} from './geometry';
import type {Rod, TableProfile} from './table';

/** Turns to compare, in degrees. Positive values raise the foot towards the home goal. */
const STEP = 5;
const LIMIT = 175;
const TURNS = Array.from({length: (2 * LIMIT) / STEP + 1}, (_, i) => i * STEP - LIMIT);
/** The slant of a figure changes slowly across the table, so nearby ones share their outlines (mm). */
const PLACE_STEP = 40;
/** Pixels matching less than this speak against a figure covering them. */
const EVEN = 0.5;
/**
 * Seen from behind a goal, two poses mirrored about the line of sight look the same. Prefer the
 * one closer to standing: a quarter-turn must explain this share more of the figure's area.
 */
const UPRIGHT_BONUS = 0.1;
/** Share of the bonus that is left when looking straight down, against noise. */
const MIN_AMBIGUITY = 0.2;
/** The opposite turn must fit worse by this share of the figure's area. */
const MIN_LEAD = 0.02;
/** Differences between the channels of a team colour that tell its hue from grey. */
const MIN_CHROMA = 45;
/** Legs in the shade of the body reflect up to this much less light than the lit head. */
const MAX_SHADE = 2.5;
/** A lamp above the table can also brighten a boot by this factor. */
const MIN_SHADE = 0.6;

type Project = (p: Point, height: number) => Point;

interface Outlines {
  /** Pixel offsets from the pivot covered in at least one pose. */
  dx: Int16Array;
  dy: Int16Array;
  /** For each turn the covered entries of `dx` and `dy`. */
  covered: Uint16Array[];
  /** Mean number of covered pixels. */
  area: number;
  /** How much a standing leg looks like a turned one, 0 to 1. */
  ambiguity: number;
}

/**
 * Measures how far a rod is turned. The projected outline of a whole figure is compared with the
 * team colour for every turn. All figures of a rod share the angle and are judged together.
 * Unlike looking for a foot this also recognises a leg hidden behind the head: a standing
 * figure would cover pixels that show the field instead.
 */
export class FigureAngle {
  private readonly outlines = new Map<string, Outlines>();

  constructor(
    private readonly profile: TableProfile,
    private readonly project: Project,
  ) {}

  /** Quarter-turns, positive with the foot towards the home goal. Zero if no figure is seen. */
  measure(rod: Rod, figures: number[], match: (x: number, y: number) => number): number {
    const scores = new Float64Array(TURNS.length);
    let area = 0;
    let bonus = 0;
    for (const y of figures) {
      const place = Math.round(y / PLACE_STEP) * PLACE_STEP;
      const key = rod.index + '/' + place;
      let outline = this.outlines.get(key);
      if (!outline) this.outlines.set(key, (outline = this.outline(rod.x, place)));
      const pivot = this.project({x: rod.x, y}, this.profile.rodHeight);
      const col = Math.round(pivot.x);
      const row = Math.round(pivot.y);
      const evidence = new Float32Array(outline.dx.length);
      for (let i = 0; i < evidence.length; i++) {
        evidence[i] = match(col + outline.dx[i]!, row + outline.dy[i]!) - EVEN;
      }
      outline.covered.forEach((pixels, turn) => {
        let sum = 0;
        for (const i of pixels) sum += evidence[i]!;
        scores[turn] += sum;
      });
      area += outline.area;
      bonus += outline.area * UPRIGHT_BONUS * outline.ambiguity;
    }
    if (!area) return 0;
    const score = (i: number) => (scores[i]! - (bonus * Math.abs(TURNS[i]!)) / 90) / area;
    let best = 0;
    for (let i = 1; i < TURNS.length; i++) if (score(i) > score(best)) best = i;
    // A spinning rod smears its figures to both sides.
    if (score(best) - score(TURNS.length - 1 - best) < MIN_LEAD) return 0;
    return TURNS[best]! / 90;
  }

  private outline(x: number, y: number): Outlines {
    const {figure, rodHeight} = this.profile;
    const pivot = this.project({x, y}, rodHeight);
    const {headAbovePivot: head, pivotToFoot: foot, chestWidth, footWidth, footDepth} = figure;
    // From, to (mm below the pivot), half depth and half width of head, chest, leg and boot.
    const parts = [
      [-head, -head * 0.42, head * 0.27, head * 0.27],
      [-head * 0.47, foot * 0.28, 11, chestWidth * 0.475],
      [foot * 0.25, foot * 0.78, footDepth * 0.3, footWidth * 0.4],
      [foot * 0.74, foot, footDepth * 0.5, footWidth * 0.5],
    ] as const;
    const index = new Map<number, number>();
    const dx: number[] = [];
    const dy: number[] = [];
    let total = 0;
    const covered = TURNS.map((degrees) => {
      const sin = Math.sin((degrees * Math.PI) / 180);
      const cos = Math.cos((degrees * Math.PI) / 180);
      const pixels = new Set<number>();
      for (const [from, to, depth, width] of parts) {
        const corners: Point[] = [];
        for (const u of [from, to]) {
          for (const v of [-depth, depth]) {
            for (const w of [-width, width]) {
              const p = this.project(
                {x: x + v * cos - u * sin, y: y + w},
                rodHeight - u * cos - v * sin,
              );
              corners.push({x: p.x - pivot.x, y: p.y - pivot.y});
            }
          }
        }
        fill(convexHull(corners), (px, py) => {
          const key = py * 4096 + px;
          let i = index.get(key);
          if (i === undefined) {
            index.set(key, (i = dx.length));
            dx.push(px);
            dy.push(py);
          }
          pixels.add(i);
        });
      }
      total += pixels.size;
      return Uint16Array.from(pixels);
    });
    return {
      dx: Int16Array.from(dx),
      dy: Int16Array.from(dy),
      covered,
      area: total / TURNS.length,
      ambiguity: this.ambiguity(x, y, pivot),
    };
  }

  /**
   * From above, a standing leg hides below its rod, so it cannot be mistaken for a turned one.
   * The flatter the view, the longer it gets in the picture compared with a flat leg.
   */
  private ambiguity(x: number, y: number, pivot: Point): number {
    const {rodHeight, figure} = this.profile;
    const standing = distance(pivot, this.project({x, y}, rodHeight - figure.pivotToFoot));
    const flat = distance(pivot, this.project({x: x - figure.pivotToFoot, y}, rodHeight));
    return Math.max(MIN_AMBIGUITY, Math.min(1, (1.5 * standing) / flat));
  }
}

/** Visits every pixel whose centre lies in a convex polygon. */
function fill(polygon: Point[], visit: (x: number, y: number) => void): void {
  const ys = polygon.map((p) => p.y);
  for (let y = Math.ceil(Math.min(...ys)); y <= Math.max(...ys); y++) {
    let left = Infinity;
    let right = -Infinity;
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length]!;
      if (Math.min(a.y, b.y) > y || Math.max(a.y, b.y) < y) return;
      const x = a.y === b.y ? a.x : a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
      left = Math.min(left, x, a.y === b.y ? b.x : x);
      right = Math.max(right, x, a.y === b.y ? b.x : x);
    });
    for (let x = Math.ceil(left); x <= right; x++) visit(x, y);
  }
}

const greenness = (r: number, g: number, b: number) => (g - Math.max(r, b)) / Math.max(1, g);

/**
 * How well a pixel fits a figure of the given team, 0 to 1. A coloured team keeps its hue in the
 * shade. Dark figures need more contrast than the shadow they cast.
 */
export function figureMatch(
  frame: FrameData,
  color: Rgb,
  field: Rgb | null,
  team: (i: number) => number,
): (x: number, y: number) => number {
  const {width, height, data} = frame;
  const peak = (c: Rgb) => Math.max(c.r, c.g, c.b);
  const light = luminance(color.r, color.g, color.b);
  const floor = field ? luminance(field.r, field.g, field.b) : 0;
  const coloured = peak(color) - Math.min(color.r, color.g, color.b) > MIN_CHROMA;
  const scale = field ? peak(color) / Math.max(1, peak(field)) : 0;
  const hueTolerance = field
    ? Math.min(80, colorDistance(field.r * scale, field.g * scale, field.b * scale, color))
    : 0;
  const hue = (r: number, g: number, b: number) => {
    const shade = peak(color) / Math.max(1, r, g, b);
    if (!hueTolerance || !coloured || shade > MAX_SHADE || shade < MIN_SHADE) return 0;
    const distance = colorDistance(r * shade, g * shade, b * shade, color);
    return Math.min(1, 2 * (1 - distance / hueTolerance));
  };
  return (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    const i = y * width + x;
    const r = data[4 * i]!,
      g = data[4 * i + 1]!,
      b = data[4 * i + 2]!;
    // White shorts, a painted line or the ball in front of a leg say nothing about the pose.
    const least = field && isWhitish(r, g, b, floor + 35, 50) ? EVEN : 0;
    if (field && !coloured && light < 0.7 * floor) {
      const dark = (floor - luminance(r, g, b)) / (floor - light);
      // Shadow keeps the tint of the field. A lit black leg is neutral, so it may be brighter.
      const neutral = greenness(r, g, b) < greenness(field.r, field.g, field.b) / 2;
      return Math.max(least, Math.min(1, 4 * (dark - (neutral ? 0.5 : 0.6))));
    }
    return Math.max(least, team(i), hue(r, g, b));
  };
}
