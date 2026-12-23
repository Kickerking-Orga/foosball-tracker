import {FigureAngle, figureMatch} from './figure-angle';
import {colorDistance, luminance, type FrameData, type Rgb} from './color';
import {convexHull, insideConvexPolygon, type Point} from './geometry';
import {attackDirection, type Rod, type TableProfile, type Team} from './table';

/** Approximate quarter-turn at which a foot clears the ball, on all table profiles. */
export const RAISED_TILT = 0.65;

export interface RodObservation {
  /** Quarter turns relative to attack direction. +1 points the foot at the opponent. */
  tilt?: number;
  rod: Rod;
  /** Figure centres across the table (y, mm), sorted. */
  figures: number[];
  /** Whether each figure was actually seen (false = placed from the rod position only). */
  seen: boolean[];
  /** The rod is turned up: its figures lie flat above the field and the ball passes below. */
  raised?: boolean;
  /** True for raised feet pointing towards the opposing goal. */
  raisedForward?: boolean;
}

export interface FigureDetectorOptions {
  colorTolerance: number;
  /** Sampling step along the rod in mm. */
  step: number;
  /** Extra sampling lines on both sides of the rod centre (mm); the rod itself hides part of the figure. */
  sideOffset: number;
  /** Resolution of the rod position search in mm. */
  searchStep: number;
}

export const DEFAULT_FIGURE_OPTIONS: FigureDetectorOptions = {
  colorTolerance: 40,
  step: 4,
  sideOffset: 8,
  searchStep: 2,
};

const COLOR_FALLOFF = 3;

/** Reject two lighting variations which both give a full colour match for either team. */
export function distinctTeamColors({home, away}: Record<Team, Rgb>): boolean {
  const distance = colorDistance(home.r, home.g, home.b, away);
  return distance > DEFAULT_FIGURE_OPTIONS.colorTolerance * (1 - 1 / COLOR_FALLOFF);
}

/** Depth of a figure's body along the table (estimate, the chest is 22 mm, the foot 26 mm). */
const FIGURE_DEPTH = 24;
/** Minimum matching contrast across the body and its neighbours, in probe lines. */
const MIN_CONTRAST = 0.65;
/** When measuring, each figure is placed on its own within this distance of the rod model (mm). */
const REFINE_RANGE = 20;

interface Coverage {
  /** Range of figure centres (mm) for which a figure of a rod covers the sample in the image. */
  lo: Float32Array;
  hi: Float32Array;
}

interface RodModel {
  rod: Rod;
  /** Pixel indices of parallel lines through chest, head and legs. */
  pixels: Int32Array;
  lines: number;
  /** Span of a standing figure on each line, in sample indices. */
  lo: Int16Array;
  hi: Int16Array;

  /** Where another rod of the same colour can hide these samples. */
  cover: (Coverage | null)[];
}

/**
 * Locates figures from the team colour along every rod. Instead of reading figure positions
 * directly off the colour pattern, it searches the rod position whose figures – as 3D bodies from
 * foot to head, projected like the camera sees them – explain the pattern best. Seen at an angle,
 * a figure covers rod points in front of and behind it, and all figures of a rod move together,
 * so this stays correct from any viewpoint and fills in hidden figures.
 */
export class FigureLocator {
  private readonly models: RodModel[];
  private readonly samples: number;
  private readonly angle: FigureAngle;

  /**
   * @param toImageAtHeight maps a table point at height z (mm above the field) to frame pixels
   */
  constructor(
    private readonly profile: TableProfile,
    private readonly toImageAtHeight: (p: Point, z: number) => Point,
    width: number,
    height: number,
    private readonly options: FigureDetectorOptions = DEFAULT_FIGURE_OPTIONS,
  ) {
    this.samples = Math.floor(profile.width / options.step) + 1;
    this.models = profile.rods.map((rod) => this.buildModel(rod, width, height));
    this.angle = new FigureAngle(profile, toImageAtHeight);
  }

  locate(
    frame: FrameData,
    colors: Record<Team, Rgb>,
    field: Rgb | null,
  ): RodObservation[] {
    const hits = this.models.map((model) =>
      this.readHits(model, frame, colors[model.rod.team], field),
    );
    // First each rod on its own, then again without samples that a figure of another rod in the
    // same colour already explains (from the side, figures overlap neighbouring rods).
    const stops = this.models.map((model) => this.readStops(model, frame, field));
    const first = this.models.map((model, i) => this.bestOffset(model, hits[i]!, stops[i]));
    return this.models.map((model, i) => {
      if (first[i] === null) {
        return {rod: model.rod, figures: [], seen: []};
      }
      const own = hits[i]!;
      let obscured = false;
      model.cover.forEach((cover, j) => {
        if (!cover || first[j] === null) {
          return;
        }
        const centers = this.centers(this.profile.rods[j]!, first[j]!);
        for (let s = 0; s < this.samples; s++) {
          if (own[s] && centers.some((c) => cover.lo[s]! <= c && c <= cover.hi[s]!)) {
            own[s] = 0;
            obscured = true;
          }
        }
      });
      const offset = (obscured ? this.bestOffset(model, own, stops[i]) : null) ?? first[i]!;
      const figures = this.centers(model.rod, offset);
      const color = colors[model.rod.team];
      const seen = figures.map((c) => this.contrast(own, c) >= MIN_CONTRAST);
      const turn = this.angle.measure(
        model.rod,
        figures.filter((_, i) => seen[i]),
        figureMatch(frame, color, field, (p) => this.teamMatch(frame, p, color, field)),
      );
      const tilt = -attackDirection(model.rod.team) * turn || 0;
      return {
        rod: model.rod,
        figures,
        seen,
        tilt,
        raised: Math.abs(tilt) >= RAISED_TILT,
        raisedForward: tilt >= RAISED_TILT,
      };
    });
  }

  /**
   * For measuring a table whose dimensions are not configured yet: searches the rod shift beyond
   * the configured stroke, then places every figure on its own, so a wrong spacing shows up. Per
   * rod the figure centres, or null if the rod is not seen.
   */
  measure(
    frame: FrameData,
    colors: Record<Team, Rgb>,
    field: Rgb | null,
    margin: number,
  ): (number[] | null)[] {
    return this.models.map((model) => {
      const hits = this.readHits(model, frame, colors[model.rod.team], field);
      const offset = this.bestOffset(model, hits, undefined, model.rod.travel + margin);
      if (offset === null) {
        return null;
      }
      return this.centers(model.rod, offset).map((center) => this.refine(hits, center));
    });
  }

  private buildModel(rod: Rod, width: number, height: number): RodModel {
    const {profile, samples, toImageAtHeight} = this;
    const {step, sideOffset} = this.options;
    // A metal highlight can hide a figure on one scan line. Keep the evidence on
    // neighbouring lines independent, including the head and the lower body.
    const sampleSpots: [number, number][] = [
      [-sideOffset, profile.rodHeight],
      [-sideOffset / 2, profile.rodHeight],
      [0, profile.rodHeight],
      [sideOffset / 2, profile.rodHeight],
      [sideOffset, profile.rodHeight],
      [0, profile.rodHeight + 20],
      [0, profile.rodHeight - 38],
      [-20, profile.rodHeight],
      [20, profile.rodHeight],
      [-profile.figure.pivotToFoot * 0.8, profile.rodHeight],
      [profile.figure.pivotToFoot * 0.8, profile.rodHeight],
    ];
    const points: Point[] = [];
    const lines = sampleSpots.length;
    const pixels = new Int32Array(samples * lines);
    for (let s = 0; s < samples; s++) {
      sampleSpots.forEach(([dx, z], j) => {
        const p = toImageAtHeight({x: rod.x + dx, y: s * step}, z);
        points.push(p);
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        const usable = px >= 0 && py >= 0 && px < width && py < height;
        pixels[s * lines + j] = usable ? py * width + px : -1;
      });
    }
    // Hide a candidate only if its pivot is obscured. A neighbouring toe
    // touching a remote search line does not cover the player's chest.
    const pivots = Array.from({length: samples}, (_, i) =>
      toImageAtHeight({x: rod.x, y: i * step}, profile.rodHeight),
    );
    const cover = profile.rods.map((other) =>
      other.team === rod.team && other !== rod ? this.coverage(pivots, other.x) : null,
    );

    // When looking along the rod a standing figure obscures a much longer, asymmetric
    // interval than its chest width. Cache its projected edges for each possible centre.
    const lo = new Int16Array(pixels.length);
    const hi = new Int16Array(pixels.length);
    for (let s = 0; s < samples; s++) {
      const box = this.silhouette(rod.x, s * step);
      for (let j = 0; j < lines; j++) {
        const k = s * lines + j;
        const covered = (i: number) => insideConvexPolygon(box, points[i * lines + j]!);
        let start = s,
          end = s;
        while (start > 0 && covered(start - 1)) start--;
        while (end + 1 < samples && covered(end + 1)) end++;
        lo[k] = start;
        hi[k] = end;
      }
    }
    return {rod, pixels, lines, cover, lo, hi};
  }

  private silhouette(x: number, y: number, half = this.profile.figure.chestWidth / 2): Point[] {
    const {profile, toImageAtHeight} = this;
    const bottom = profile.rodHeight - profile.figure.pivotToFoot;
    const top = profile.rodHeight + profile.figure.headAbovePivot;
    return convexHull(
      [x - FIGURE_DEPTH / 2, x + FIGURE_DEPTH / 2].flatMap((x) =>
        [y - half, y + half].flatMap((y) => [bottom, top].map((z) => toImageAtHeight({x, y}, z))),
      ),
    );
  }

  /** Which of the given sample points does a figure on the rod at `rodX` hide, by figure centre? */
  private coverage(points: Point[], rodX: number): Coverage | null {
    const {profile, samples} = this;
    const envelope = this.silhouette(
      rodX,
      profile.width / 2,
      profile.width / 2 + profile.figure.chestWidth,
    );
    if (!points.some((p) => insideConvexPolygon(envelope, p))) return null;
    const lo = new Float32Array(samples).fill(Infinity);
    const hi = new Float32Array(samples).fill(-Infinity);
    const halfWidth = profile.figure.chestWidth / 2;
    const searchStep = this.options.searchStep;
    for (let center = -halfWidth; center <= profile.width + halfWidth; center += searchStep) {
      const silhouette = this.silhouette(rodX, center);
      const minX = Math.min(...silhouette.map((p) => p.x));
      const maxX = Math.max(...silhouette.map((p) => p.x));
      const minY = Math.min(...silhouette.map((p) => p.y));
      const maxY = Math.max(...silhouette.map((p) => p.y));
      for (let s = 0; s < samples; s++) {
        const p = points[s]!;
        if (
          p.x < minX ||
          p.x > maxX ||
          p.y < minY ||
          p.y > maxY ||
          !insideConvexPolygon(silhouette, p)
        ) {
          continue;
        }
        lo[s] = Math.min(lo[s]!, center - searchStep / 2);
        hi[s] = Math.max(hi[s]!, center + searchStep / 2);
      }
    }
    return {lo, hi};
  }

  /**
   * Compare the team colour across a figure with strips on either side along the rod.
   * This rejects a dark rod or goal wall, yet keeps a dark goalie interrupting a silver rod
   * outside the projected floor outline. Prefix sums keep each strip comparison constant-time.
   */
  private readHits(model: RodModel, frame: FrameData, color: Rgb, field: Rgb | null): Float32Array {
    const {samples} = this;
    const {lines} = model;
    const darkKeeper = this.darkKeeper(model.rod, color, field);
    const scores = new Float32Array(samples);
    const radius = Math.max(
      1,
      Math.round((this.profile.figure.chestWidth * 0.3) / this.options.step),
    );
    const gap = Math.round((this.profile.figure.chestWidth * 0.75) / this.options.step);
    const sums = new Float32Array(samples + 1);
    const average = (s: number) => {
      const start = Math.max(0, s - radius);
      const end = Math.min(samples, s + radius + 1);
      return end > start ? (sums[end]! - sums[start]!) / (end - start) : 0;
    };
    for (let j = 0; j < lines; j++) {
      for (let s = 0; s < samples; s++) {
        const i = model.pixels[s * lines + j]!;
        sums[s + 1] = sums[s]! + (i >= 0 ? this.teamMatch(frame, i, color, field) : 0);
      }
      for (let s = radius; s < samples - radius; s++) {
        const k = s * lines + j;
        const lo = model.lo[k],
          hi = model.hi[k];
        // The usual flanking strips would both hit the figure. Look for its projected
        // edges instead. Even one edge can survive overlap with the neighbouring figure.
        if (hi - lo >= 2 * gap) {
          const left = lo > 0 ? average(lo + radius) - average(lo - radius - 1) : 0;
          const right = hi < samples - 1 ? average(hi - radius) - average(hi + radius + 1) : 0;
          scores[s] += Math.max(0, 0.5 * (left + right));
          continue;
        }
        const centre = average(s);
        const left = centre - average(s - gap);
        const right = centre - average(s + gap);
        // A dark keeper in front of a dark goal needs two edges to reject the
        // posts. Elsewhere a dark bumper can hide the entire outer edge.
        scores[s] += darkKeeper
          ? Math.max(0, 0.8 * Math.min(left, right) + 0.2 * Math.max(left, right))
          : (Math.max(0, left) + Math.max(0, right)) / 2;
      }
    }
    return scores;
  }

  private contrast(scores: Float32Array, y: number): number {
    const s = y / this.options.step;
    const lo = Math.floor(s);
    const fraction = s - lo;
    return (scores[lo] ?? 0) * (1 - fraction) + (scores[lo + 1] ?? 0) * fraction;
  }

  private darkKeeper(rod: Rod, color: Rgb, field: Rgb | null): boolean {
    return (
      rod.role === 'goalie' &&
      rod.figures.length === 1 &&
      (!field || luminance(color.r, color.g, color.b) < luminance(field.r, field.g, field.b))
    );
  }

  /** Dark rubber is useful for deciding which outer player is hidden by a hand.
   * Never infer a player from a dark spot alone. */
  private readStops(
    model: RodModel,
    frame: FrameData,
    field: Rgb | null,
  ): Float32Array | undefined {
    if (!field) return undefined;
    const reference = luminance(field.r, field.g, field.b);
    if (!reference) return undefined;
    const stops = new Float32Array(this.samples);
    for (let s = 0; s < this.samples; s++) {
      let sum = 0;
      // The first five lines run through the shaft at pivot height.
      for (let j = 0; j < 5; j++) {
        const i = model.pixels[s * model.lines + j]! * 4;
        sum +=
          i < 0 ? reference : luminance(frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!);
      }
      stops[s] = Math.max(0, Math.min(1, 2 * (1 - sum / (5 * reference))));
    }
    return stops;
  }

  private bestOffset(
    model: RodModel,
    hits: Float32Array,
    stops?: Float32Array,
    range = model.rod.travel,
  ): number | null {
    const {rod} = model;
    // The pair of rubber stops travels with a single goalie. At full travel the outer
    // stop meets the wall. Their spacing therefore follows the configured stroke.
    // Estimate a bumper width of just over one shaft diameter. Never use
    // this cue when measuring the stroke itself.
    const halfStop = this.profile.rodDiameter * 0.6;
    const stop = this.profile.width / 2 - rod.travel - halfStop;
    const useStops =
      rod.role === 'goalie' && rod.figures.length === 1 && range === rod.travel && stop > 0;
    let bestOffset: number | null = null;
    let bestScore = 0;
    for (let offset = -range; offset <= range; offset += this.options.searchStep) {
      let score = 0;
      let strongest = 0;
      for (const y of rod.figures) {
        const match = this.contrast(hits, y + offset);
        score += match;
        strongest = Math.max(strongest, match);
      }
      if (useStops) {
        const center = rod.figures[0]! + offset;
        const left = this.contrast(hits, center - stop);
        const right = this.contrast(hits, center + stop);
        score += 1.5 * Math.min(left, right);
        strongest = score;
        // A post or scoreboard can hide one stop. A single stop only ranks
        // candidates with independent evidence of a keeper. Require dark
        // rubber at the same position as the edge to reject painted posts.
        if (stops) {
          const leftRubber = this.contrast(stops, center - stop);
          const rightRubber = this.contrast(stops, center + stop);
          score +=
            2 * (leftRubber + rightRubber) + 0.5 * Math.max(left * leftRubber, right * rightRubber);
        }
      } else if (stops) {
        const gap = (this.profile.figure.chestWidth + this.profile.rodDiameter) / 2;
        score +=
          0.5 *
          (this.contrast(stops, rod.figures[0]! + offset - gap) +
            this.contrast(stops, rod.figures.at(-1)! + offset + gap));
      }
      if (strongest < MIN_CONTRAST) continue;
      if (
        bestOffset === null ||
        score > bestScore ||
        (score === bestScore && Math.abs(offset) < Math.abs(bestOffset))
      ) {
        bestScore = score;
        bestOffset = offset;
      }
    }
    return bestOffset;
  }

  private refine(hits: Float32Array, center: number): number {
    let best = center;
    let bestScore = 0;
    for (let c = center - REFINE_RANGE; c <= center + REFINE_RANGE; c += this.options.searchStep) {
      const score = this.contrast(hits, c);
      if (
        score > bestScore ||
        (score === bestScore && Math.abs(c - center) < Math.abs(best - center))
      ) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  private teamMatch(frame: FrameData, i: number, color: Rgb, field: Rgb | null): number {
    const r = frame.data[i * 4]!;
    const g = frame.data[i * 4 + 1]!;
    const b = frame.data[i * 4 + 2]!;
    const distance = colorDistance(r, g, b, color);
    const tolerance = this.options.colorTolerance;
    // Compression and resizing mix the dark shirt or bright plastic with field colour.
    // Fade marginal matches instead of flipping them on and off as the rod moves.
    if (tolerance <= 0) return distance === 0 ? 1 : 0;
    const fieldDistance = field ? colorDistance(r, g, b, field) : tolerance;
    return Math.max(
      0,
      Math.min(
        1,
        ((tolerance - distance) * COLOR_FALLOFF) / tolerance,
        (fieldDistance - distance + 8) / 20,
      ),
    );
  }

  private centers(rod: Rod, offset: number): number[] {
    return rod.figures.map((y) => y + offset);
  }
}
