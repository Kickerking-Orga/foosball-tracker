import {figureTilt} from './figure-angle';
import {colorDistance, isWhitish, luminance, type FrameData, type Rgb} from './color';
import {convexHull, insideConvexPolygon, type Point} from './geometry';
import {attackDirection, type Rod, type TableProfile, type Team} from './table';

/** Approximate quarter-turn at which a foot clears the ball. */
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
const MIN_FOOT_CONTRAST = 0.34;
/** Reject an ambiguous turn when the two directions have similar support. */
const MIN_DIRECTION_MARGIN = 0.18;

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
  }

  /** Optional ball position is the latest reliable measurement in table mm, never a pin estimate. */
  locate(
    frame: FrameData,
    colors: Record<Team, Rgb>,
    field: Rgb | null,
    ball: Point | null = null,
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
      const bodies = figures.map((y) => this.silhouette(model.rod.x, y));
      const direction =
        this.raised(model.rod, frame, color, field, figures, bodies, ball) ||
        (field && figures.length >= 2
          ? this.repeatedFootDirection(model.rod, frame, color, field, figures, bodies)
          : 0);
      const seen = figures.map((c) => this.contrast(own, c) >= MIN_CONTRAST);
      const fit = figureTilt(
        this.profile,
        model.rod,
        figures,
        seen,
        direction,
        this.toImageAtHeight,
        (x, y) => {
          const col = Math.floor(x),
            row = Math.floor(y);
          if (col < 0 || row < 0 || col >= frame.width || row >= frame.height) return 0;
          return this.teamMatch(frame, row * frame.width + col, color, field);
        },
      );
      return {
        rod: model.rod,
        figures,
        seen,
        tilt: direction ? direction * Math.max(RAISED_TILT, Math.abs(fit)) : fit,
        raised: !!direction,
        raisedForward: direction === 1,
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

  /** +1 for raised feet towards the opposing goal, -1 towards the own goal, 0 otherwise. */
  private raised(
    rod: Rod,
    frame: FrameData,
    color: Rgb,
    field: Rgb | null,
    figures: number[],
    bodies: Point[][],
    ball: Point | null,
  ): number {
    const {profile, toImageAtHeight} = this;
    const {rodHeight, figure} = profile;
    const at = (x: number, y: number, z = rodHeight) => {
      const px = toImageAtHeight({x, y}, z);
      const ix = Math.round(px.x);
      const iy = Math.round(px.y);
      if (ix < 0 || iy < 0 || ix >= frame.width || iy >= frame.height) return 0;
      return this.teamMatch(frame, iy * frame.width + ix, color, field);
    };
    const halfPatch = figure.footWidth / 4;
    const patch = (x: number, y: number) =>
      (at(x, y - halfPatch) + at(x, y) + at(x, y + halfPatch)) / 3;
    const reach = attackDirection(rod.team) * figure.pivotToFoot;
    const dark =
      field && luminance(color.r, color.g, color.b) < 0.7 * luminance(field.r, field.g, field.b);
    let forward = 0;
    let back = 0;
    let foreshortened = 0;
    for (const [index, y] of figures.entries()) {
      const body = bodies[index]!;
      const evidence = (dx: number) => {
        const sample = (fraction: number) => {
          const x = rod.x + dx * fraction;
          const beside = (at(x, y - figure.footWidth) + at(x, y + figure.footWidth)) / 2;
          return Math.max(0, patch(x, y) - beside);
        };
        // A raised foot must connect to a leg. Shadows can continue past the toe.
        const leg = (sample(0.35) + sample(0.5)) / 2;
        const toe = sample(1);
        const foot = (sample(0.7) + sample(0.85) + toe) / 3;
        const beyond = (sample(1.35) + sample(1.55)) / 2;
        const score = Math.min(leg, foot) - 0.6 * beyond;
        const atHeight = (fraction: number) =>
          toImageAtHeight({x: rod.x + dx * fraction, y}, rodHeight);
        const overlaps = (fraction: number) => insideConvexPolygon(body, atHeight(fraction));
        if (!overlaps(0.75)) return score - 0.15 * sample(-0.8);

        // From behind a goal a standing figure can cover nearly all the probes.
        // On the head side look for a toe beyond the head. On the other side the
        // standing foot and its shadow can both look like a raised leg, so require
        // a distinct end beyond the standing silhouette before accepting a turn.
        const pivot = atHeight(0);
        const flat = atHeight(1);
        const down = toImageAtHeight({x: rod.x, y}, rodHeight - figure.pivotToFoot);
        const towardFloor =
          (down.x - pivot.x) * (flat.x - pivot.x) + (down.y - pivot.y) * (flat.y - pivot.y) > 0;
        if (!towardFloor) {
          if (overlaps(1.05)) return 0;
          // A toe past the head supports a reflective shin. Strong contrast at
          // both ends can instead be an aligned player from another rod.
          return Math.min(score + 0.1 * toe, toe, 1 - 0.7 * sample(-1) ** 2);
        }
        // Dark shadows make a deeply foreshortened leg unreliable.
        if (!overlaps(dark ? 1.2 : 1.5)) foreshortened += Math.sign(dx);
        if (overlaps(1.15)) return 0;
        return Math.max(0, Math.min(leg, foot, sample(1.15)) - 1.5 * beyond - 0.3);
      };
      forward += evidence(reach);
      back += evidence(-reach);
    }
    if (Math.max(back, forward) < MIN_FOOT_CONTRAST * figures.length) {
      // From behind a goal, a raised foot pointing at the lens can almost
      // coincide with the standing foot. Check this pose in table coordinates.
      if (Math.abs(foreshortened) > figures.length / 2 && dark !== null) {
        const toward = Math.sign(foreshortened);
        return (
          this.foreshortenedTurn(rod.x, figures, toward, at, dark, ball) * toward * Math.sign(reach)
        );
      }
      return 0;
    }
    if (Math.abs(forward - back) < MIN_DIRECTION_MARGIN * figures.length) return 0;
    return forward > back ? 1 : -1;
  }

  /** For figures seen end-on, compare projected poses across the entire rod.
   * Returns +1 for feet towards the camera, -1 away, or 0 without clear support. */
  private foreshortenedTurn(
    rodX: number,
    figures: number[],
    toward: number,
    match: (x: number, y: number, z: number) => number,
    dark: boolean,
    ball: Point | null,
  ): number {
    const {rodHeight, figure} = this.profile;
    const {headAbovePivot: h, pivotToFoot: f, footWidth: width} = figure;
    const pose = (sin: number, cos: number) => {
      // Perspective changes the spacing of heads and feet as the rod rotates.
      // Compare colour across each section with both flanks of the figure.
      const section = (...distances: number[]) => {
        let centre = 0;
        let outside = 0;
        for (const distance of distances) {
          const x = rodX + toward * distance * sin;
          const z = rodHeight - distance * cos;
          for (const y of figures) {
            const probe = (offset: number) => match(x, y + offset * width, z);
            centre += (probe(-0.36) + probe(-0.18) + probe(0) + probe(0.18) + probe(0.36)) / 5;
            outside += (probe(-1.1) + probe(-0.9) + probe(0.9) + probe(1.1)) / 4;
          }
        }
        const count = distances.length * figures.length;
        return {match: centre / count, edge: (centre - outside) / count};
      };
      const head = section(-h * 0.75, -h * 0.95);
      const shin = section(f * 0.35, f * 0.5, f * 0.6);
      const toe = section(f * 0.78, f * 0.89, f);
      return {head, shin, toe, alignment: head.edge + shin.edge + toe.edge};
    };
    const upright = pose(0, 1);
    const flat = pose(1, 0);
    const folded = pose(-Math.sqrt(3) / 2, 0.5);
    if (!dark) {
      // The visible length shortens again once a leg is above horizontal.
      // Compare 90° and 120° towards the camera against 60° away from it.
      const over = pose(Math.sqrt(3) / 2, -0.5);
      const near = flat.alignment > over.alignment ? flat : over;
      // A pinned ball and a lifted foot both shorten the visible leg.
      // Check for a toe beyond the head. Otherwise compare the folded
      // pose with the angle at which the foot just clears a ball.
      const farShin = near === over && flat.shin.edge < 0.35;
      if (
        folded.head.edge > 0.6 &&
        folded.shin.edge > 0.6 &&
        folded.toe.edge > 0.5 &&
        folded.alignment > upright.alignment + 0.2 &&
        (farShin || folded.toe.edge > near.toe.edge + 0.1)
      ) {
        if (pose(-1, 0).toe.edge > 0.4) return -1;
        const pinCos = Math.max(0, Math.min(1, (rodHeight - this.profile.ballDiameter) / f));
        const blocking = pose(-Math.sqrt(1 - pinCos * pinCos), pinCos);
        // A ball beyond the foot's reach or on the other side of the shaft
        // rules out a pin. Still require the raised silhouette to fit better.
        const radius = this.profile.ballDiameter / 2;
        const along = ball && (rodX - ball.x) * toward;
        const clear = along !== null && (along < -radius || along > f + radius);
        // Prefer a foot towards the lens only if its end and the whole
        // silhouette agree. The visible head can look like a short toe.
        if (
          clear &&
          near.alignment > folded.alignment &&
          near.head.edge > 0.5 &&
          near.toe.edge > folded.toe.edge &&
          Math.min(near.shin.edge, near.toe.edge) > 0.7
        ) {
          return 1;
        }
        const distinctToe = folded.toe.edge > near.toe.edge + 0.1;
        if (folded.alignment > blocking.alignment + (clear && distinctToe ? 0.1 : 0.45)) return -1;

        // Allow one extra ball radius of lateral travel since the measurement.
        const canPin =
          ball && !clear && figures.some((y) => Math.abs(ball.y - y) <= 2 * radius + width / 2);
        if (!canPin && upright.shin.edge < MIN_FOOT_CONTRAST) {
          // A short swing can stop between 60° and horizontal. A pin can
          // look similar, so require a gap where a standing leg would be.
          const angle = (70 * Math.PI) / 180;
          const swing = pose(-Math.sin(angle), Math.cos(angle));
          if (
            swing.head.edge > (ball ? 0.25 : MIN_FOOT_CONTRAST) &&
            Math.min(swing.shin.edge, swing.toe.edge) > 0.6 &&
            swing.toe.edge > folded.toe.edge - 0.1
          ) {
            return -1;
          }
        }
        return 0;
      }
      if (
        near.head.edge > 0.5 &&
        near.shin.edge > 0.6 &&
        near.toe.edge > 0.55 &&
        near.alignment > upright.alignment + 0.15 &&
        near.toe.edge > upright.toe.edge + 0.2 &&
        near.toe.edge > folded.toe.edge + 0.1
      ) {
        return 1;
      }
      return 0;
    }

    // Just past horizontal, a dark boot pointing at the lens can project
    // onto the standing toe. Compare how the shins and toes line up across
    // the whole rod. A shadow extending a single foot is insufficient.
    if (figures.length >= 2 && flat.shin.edge > 0.6) {
      for (const degrees of [105, 115]) {
        const angle = (degrees * Math.PI) / 180;
        const over = pose(Math.sin(angle), Math.cos(angle));
        if (
          Math.min(over.head.edge, over.shin.edge, over.toe.edge) > 0.7 &&
          over.shin.edge > upright.shin.edge &&
          over.toe.edge > upright.toe.edge &&
          over.alignment > Math.max(flat.alignment, folded.alignment)
        ) {
          return 1;
        }
      }
    }

    // A compact silhouette with no standing or horizontal toe on the near
    // side is a strong clue even when the head and shin partially overlap.
    if (
      upright.toe.edge < 0.15 &&
      flat.toe.edge < 0.35 &&
      folded.head.edge > 0.3 &&
      ((Math.min(folded.head.match, folded.shin.match, folded.toe.match) > 0.6 &&
        folded.toe.edge > 0.3) ||
        // A reflective toe can disappear entirely. The opposite end
        // must then terminate sharply between the standing shin and toe.
        (Math.min(upright.shin.edge, upright.head.edge) > 0.55 && folded.shin.edge > 0.3))
    ) {
      return -1;
    }
    const reverse = pose(-1, 0);
    if (
      reverse.head.edge > 0.8 &&
      reverse.shin.edge > 0.25 &&
      reverse.toe.edge > 0.35 &&
      reverse.head.edge + reverse.toe.edge > upright.head.edge + upright.toe.edge + 0.35
    ) {
      return -1;
    }
    // With sufficient parallax the two ends of the silhouette disambiguate
    // even uniformly coloured figures.
    if (
      flat.head.edge > upright.head.edge + 0.1 &&
      flat.toe.edge > upright.toe.edge + 0.1 &&
      Math.min(flat.head.edge, flat.shin.edge, flat.toe.edge) > 0.55
    ) {
      return 1;
    }
    // Overhead light brightens the exposed leg. For a subtle highlight
    // require good head alignment as well as a clear gain at the toe.
    const darkest = Math.max(flat.shin.match, flat.toe.match);
    if (
      flat.head.match > 0.55 &&
      Math.min(flat.shin.match, flat.toe.match) > 0.25 &&
      flat.head.match > (flat.shin.match + flat.toe.match) * 0.5 + 0.05 &&
      (darkest < 0.75 || (darkest < 0.83 && flat.head.edge > upright.head.edge - 0.08)) &&
      flat.alignment > upright.alignment + 0.1 &&
      flat.toe.edge > upright.toe.edge + 0.15
    ) {
      return 1;
    }
    if (
      folded.head.edge > 0.55 &&
      folded.toe.edge > 0.48 &&
      folded.toe.edge + folded.head.edge > upright.toe.edge + upright.head.edge + 0.15
    ) {
      return -1;
    }
    return 0;
  }

  /** A shin in shadow, white shorts or a specular boot can break the
   * continuous leg required by raised(). Check the ends of multiple figures
   * independently. A single ball or printed spot cannot tilt the entire rod. */
  private repeatedFootDirection(
    rod: Rod,
    frame: FrameData,
    color: Rgb,
    field: Rgb,
    figures: number[],
    bodies: Point[][],
  ): number {
    const {rodHeight, figure} = this.profile;
    const floor = luminance(field.r, field.g, field.b);
    const dark = luminance(color.r, color.g, color.b) < 0.7 * floor;
    const {data, width, height} = frame;
    const targetChroma = Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b);

    const match = (x: number, y: number, z: number, shorts: boolean) => {
      const px = this.toImageAtHeight({x, y}, z);
      const ix = Math.floor(px.x);
      const iy = Math.floor(px.y);
      if (ix < 0 || iy < 0 || ix >= width || iy >= height) return 0;
      const i = iy * width + ix;
      const r = data[4 * i]!,
        g = data[4 * i + 1]!,
        b = data[4 * i + 2]!;
      if (shorts) return isWhitish(r, g, b, floor + 35, 50) ? 1 : 0;
      const team = this.teamMatch(frame, i, color, field);
      // A dark boot needs more contrast than the shadow it casts.
      if (dark) return team * Math.max(0, Math.min(1, (0.75 - luminance(r, g, b) / floor) * 4));
      // Highlighted plastic can be more saturated than the shaded body.
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const tolerance = this.options.colorTolerance;
      if (team === 1 || targetChroma <= tolerance || chroma <= targetChroma || tolerance <= 0)
        return team;
      const scale = targetChroma / chroma;
      const distance = colorDistance(r * scale, g * scale, b * scale, color);
      return Math.max(team, Math.min(1, 2 * (1 - distance / tolerance)));
    };

    const head = figure.headAbovePivot / figure.pivotToFoot;
    const votes = (reach: number) => {
      let count = 0;
      let requireAll = false;
      for (const [index, y] of figures.entries()) {
        const overlaps = (x: number, z: number) =>
          insideConvexPolygon(bodies[index]!, this.toImageAtHeight({x: rod.x + x, y}, z));
        // Seen from behind the goal, a leg raised 60° can project farther
        // than a horizontal one. Only accept that ambiguous pose when
        // every figure shows a matching boot outside its upright silhouette.
        const inclined = dark && overlaps(reach * 0.95, rodHeight);
        const dx = inclined ? (reach * Math.sqrt(3)) / 2 : reach;
        const dz = inclined ? -figure.pivotToFoot / 2 : 0;
        if (inclined) {
          requireAll = true;
          if (overlaps(dx * 0.85, rodHeight + dz * 0.85)) return 0;
        } else if (!dark && overlaps(dx * 0.75, rodHeight)) {
          continue;
        }
        const sample = (fraction: number, shorts = false) => {
          const x = rod.x + dx * fraction;
          const z = rodHeight + dz * fraction;
          const at = (d: number) => match(x, y + d * figure.footWidth, z, shorts);
          return (at(-0.25) + at(0) + at(0.25)) / 3 - (at(-1.1) + at(1.1)) / 2;
        };
        // Require colour at the tip and a clear end beyond it. Dark shadows
        // can extend the silhouette, so check right behind the toe as well.
        const tip = (sample(0.8) + sample(0.9) + sample(1)) / 3;
        if (tip < (inclined ? 0.9 : MIN_FOOT_CONTRAST)) continue;
        const beyond = inclined
          ? (sample(1.25) + sample(1.35)) / 2
          : dark
            ? (sample(1.15) + sample(1.3)) / 2
            : (sample(1.4) + sample(1.55)) / 2;
        if (tip - beyond < MIN_FOOT_CONTRAST || beyond > MIN_FOOT_CONTRAST) continue;
        const leg = (shorts: boolean) =>
          (sample(0.35, shorts) + sample(0.5, shorts) + sample(0.6, shorts)) / 3;
        const crown =
          dark && !inclined
            ? (sample(-head) + sample(-head * 1.1)) / 2
            : (sample(-head * 0.6) + sample(-head * 0.85)) / 2;
        const aligned =
          leg(false) > (inclined ? 0.9 : 0.6) &&
          crown > 0.55 &&
          (sample(-0.75) + sample(-0.9)) / 2 < 0.55;
        if (aligned || (!dark && leg(true) > 0.55)) count++;
      }
      return requireAll && count !== figures.length ? 0 : count;
    };
    const reach = attackDirection(rod.team) * figure.pivotToFoot;
    const forward = votes(reach);
    const back = votes(-reach);
    return Math.max(forward, back) > figures.length / 2 && Math.abs(forward - back) >= 2
      ? Math.sign(forward - back)
      : 0;
  }

  private centers(rod: Rod, offset: number): number[] {
    return rod.figures.map((y) => y + offset);
  }
}
