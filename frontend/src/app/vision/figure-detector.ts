import {colorDistance, type FrameData, type Rgb} from './color';
import {convexHull, insideConvexPolygon, type Point} from './geometry';
import type {Rod, TableProfile, Team} from './table';

export interface RodObservation {
  rod: Rod;
  /** Figure centres across the table (y, mm), sorted. */
  figures: number[];
  /** Whether each figure was actually seen (false = placed from the rod position only). */
  seen: boolean[];
  /** The rod is turned up: its figures lie flat above the field and the ball passes below. */
  raised?: boolean;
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

/** Depth of a figure's body along the table (estimate, the chest is 22 mm, the foot 26 mm). */
const FIGURE_DEPTH = 24;
/** Legs are sampled this far below the rod axis, where no rod is in the way. */
const LEG_DROP = 50;
const LEG_OFFSETS = [-5, 0, 5];
const POINTS_PER_SAMPLE = 6;
/** Penalty for a sample the model says is covered but which shows no team colour. */
const MISS_WEIGHT = 0.5;
/** When measuring, each figure is placed on its own within this distance of the rod model (mm). */
const REFINE_RANGE = 20;
/**
 * Probes at rod height in front of the rod (+) and behind it (−), in the direction the team
 * plays (mm). A figure turned up lies flat there – head 42 mm forward, foot 72 mm back – where a
 * standing one is not.
 */
const RAISED_PROBES = [30, -40, -55];
/** At least this many probes must decide, and this share of them show the team colour. */
const MIN_RAISED_PROBES = 6;
const RAISED_SHARE = 0.5;

interface Coverage {
  /** Range of figure centres (mm) for which a figure of a rod covers the sample in the image. */
  lo: Float32Array;
  hi: Float32Array;
}

interface RodModel {
  rod: Rod;
  /**
   * Frame pixel index of the sample points per sample along the rod: beside the rod at chest
   * height and at leg height. -1 = unusable: outside the frame, or the field is not behind it in
   * the image – against a wall or the goal a dark figure cannot be told from its background.
   */
  pixels: Int32Array;
  /**
   * Per rod index: where that rod's figures cover this rod's samples. Kept for the rod itself
   * and for the other rods of the same team, whose figures can hide in the same colour.
   */
  cover: (Coverage | null)[];
  /** Frame pixel index of each raised probe per sample; -1 = unusable. */
  raisedPixels: Int32Array;
  /** Per raised probe: where a standing figure of the rod hides it anyway, by figure centre. */
  raisedCover: Coverage[];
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

  locate(frame: FrameData, colors: Record<Team, Rgb>, field: Rgb | null): RodObservation[] {
    const hits = this.models.map((model) =>
                                   this.readHits(model, frame, colors[model.rod.team], field),
    );
    // First each rod on its own, then again without samples that a figure of another rod in the
    // same colour already explains (from the side, figures overlap neighbouring rods).
    const first = this.models.map((model, i) => this.bestOffset(model, hits[i]!));
    return this.models.map((model, i) => {
      if (first[i] === null) {
        return {rod: model.rod, figures: [], seen: []};
      }
      const own = new Int8Array(hits[i]!);
      model.cover.forEach((cover, j) => {
        if (!cover || j === i || first[j] === null) {
          return;
        }
        const centers = this.centers(this.profile.rods[j]!, first[j]!);
        for (let s = 0; s < this.samples; s++) {
          if (centers.some((c) => cover.lo[s]! <= c && c <= cover.hi[s]!)) {
            own[s] = -1;
          }
        }
      });
      const offset = this.bestOffset(model, own) ?? first[i]!;
      const figures = this.centers(model.rod, offset);
      return {
        rod: model.rod,
        figures,
        seen: this.seen(model, own, figures),
        raised: this.raised(model, frame, colors[model.rod.team], field, figures),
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
      const offset = this.bestOffset(model, hits, model.rod.travel + margin);
      if (offset === null) {
        return null;
      }
      return this.centers(model.rod, offset).map((center) => this.refine(model, hits, center));
    });
  }

  private buildModel(rod: Rod, width: number, height: number): RodModel {
    const {profile, samples, toImageAtHeight} = this;
    const {step, sideOffset} = this.options;
    const sampleSpots: [number, number][] = [
      ...[-sideOffset, 0, sideOffset].map((dx): [number, number] => [dx, profile.rodHeight]),
      ...LEG_OFFSETS.map((dx): [number, number] => [dx, profile.rodHeight - LEG_DROP]),
    ];
    const fieldArea = [
      {x: 0, y: 0},
      {x: profile.length, y: 0},
      {x: profile.length, y: profile.width},
      {x: 0, y: profile.width},
    ].map((p) => toImageAtHeight(p, 0));
    const points: Point[] = [];
    const pixels = new Int32Array(samples * POINTS_PER_SAMPLE);
    for (let s = 0; s < samples; s++) {
      sampleSpots.forEach(([dx, z], j) => {
        const p = toImageAtHeight({x: rod.x + dx, y: s * step}, z);
        points.push(p);
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        const usable =
          px >= 0 && py >= 0 && px < width && py < height && insideConvexPolygon(fieldArea, p);
        pixels[s * POINTS_PER_SAMPLE + j] = usable ? py * width + px : -1;
      });
    }
    const cover = profile.rods.map((other) =>
                                     other.team === rod.team ? this.coverage(points, other.x) : null,
    );

    const facing = rod.team === 'home' ? 1 : -1;
    const raisedPixels = new Int32Array(samples * RAISED_PROBES.length);
    const raisedCover = RAISED_PROBES.map((dx, j) => {
      const probes: Point[] = [];
      for (let s = 0; s < samples; s++) {
        const p = toImageAtHeight({x: rod.x + facing * dx, y: s * step}, profile.rodHeight);
        probes.push(p);
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        const usable =
          px >= 0 && py >= 0 && px < width && py < height && insideConvexPolygon(fieldArea, p);
        raisedPixels[s * RAISED_PROBES.length + j] = usable ? py * width + px : -1;
      }
      return this.coverage(probes, rod.x, 1);
    });
    return {rod, pixels, cover, raisedPixels, raisedCover};
  }

  /** Which of the given sample points does a figure on the rod at `rodX` hide, by figure centre? */
  private coverage(points: Point[], rodX: number, perSample = POINTS_PER_SAMPLE): Coverage {
    const {profile, samples, toImageAtHeight} = this;
    const lo = new Float32Array(samples).fill(Infinity);
    const hi = new Float32Array(samples).fill(-Infinity);
    const bottom = profile.rodHeight - profile.figure.pivotToFoot;
    const top = profile.rodHeight + profile.figure.headAbovePivot;
    const halfWidth = profile.figure.chestWidth / 2;
    const searchStep = this.options.searchStep;
    for (let center = -halfWidth; center <= profile.width + halfWidth; center += searchStep) {
      const silhouette = convexHull(
        [rodX - FIGURE_DEPTH / 2, rodX + FIGURE_DEPTH / 2].flatMap((x) =>
                                                                     [center - halfWidth, center + halfWidth].flatMap((y) =>
                                                                                                                        [bottom, top].map((z) => toImageAtHeight({x, y}, z)),
                                                                     ),
        ),
      );
      const minX = Math.min(...silhouette.map((p) => p.x));
      const maxX = Math.max(...silhouette.map((p) => p.x));
      const minY = Math.min(...silhouette.map((p) => p.y));
      const maxY = Math.max(...silhouette.map((p) => p.y));
      for (let s = 0; s < samples; s++) {
        let covered = false;
        for (let j = 0; j < perSample && !covered; j++) {
          const p = points[s * perSample + j]!;
          covered =
            p.x >= minX &&
            p.x <= maxX &&
            p.y >= minY &&
            p.y <= maxY &&
            insideConvexPolygon(silhouette, p);
        }
        if (!covered) {
          continue;
        }
        lo[s] = Math.min(lo[s]!, center - searchStep / 2);
        hi[s] = Math.max(hi[s]!, center + searchStep / 2);
      }
    }
    return {lo, hi};
  }

  /** Per sample: 1 = team colour, 0 = something else, -1 = unusable. */
  private readHits(model: RodModel, frame: FrameData, color: Rgb, field: Rgb | null): Int8Array {
    const {samples} = this;
    const hits = new Int8Array(samples);
    for (let s = 0; s < samples; s++) {
      let state = -1;
      for (let j = 0; j < POINTS_PER_SAMPLE; j++) {
        const i = model.pixels[s * POINTS_PER_SAMPLE + j]!;
        if (i < 0) {
          continue;
        }
        state = Math.max(state, 0);
        if (this.teamColored(frame, i, color, field)) {
          state = 1;
          break;
        }
      }
      hits[s] = state;
    }
    // Close single-sample holes (e.g. a specular highlight).
    for (let s = 1; s < samples - 1; s++) {
      if (hits[s] === 0 && hits[s - 1] === 1 && hits[s + 1] === 1) {
        hits[s] = 1;
      }
    }
    return hits;
  }

  /** Rod shift whose figures explain the hits best, or null without enough evidence. */
  private bestOffset(model: RodModel, hits: Int8Array, range = model.rod.travel): number | null {
    const {rod} = model;
    const own = model.cover[rod.index]!;
    let hitCount = 0;
    for (let s = 0; s < this.samples; s++) {
      if (hits[s] === 1) {
        hitCount++;
      }
    }
    if (hitCount < 2) {
      return null;
    }

    let bestOffset = 0;
    let bestScore = -Infinity;
    for (let offset = -range; offset <= range; offset += this.options.searchStep) {
      const centers = this.centers(rod, offset);
      let score = 0;
      for (let s = 0; s < this.samples; s++) {
        const hit = hits[s]!;
        if (hit < 0) {
          continue;
        }
        const cover = centers.some((c) => own.lo[s]! <= c && c <= own.hi[s]!);
        if (hit === 1) {
          score += cover ? 1 : -1;
        }
        else if (cover) {
          score -= MISS_WEIGHT;
        }
      }
      // Prefer the smaller shift on ties, so a barely seen rod stays near its centre.
      if (score > bestScore || (score === bestScore && Math.abs(offset) < Math.abs(bestOffset))) {
        bestScore = score;
        bestOffset = offset;
      }
    }
    return bestOffset;
  }

  /** Centre of a single figure near `center` that explains the hits it would hide best. */
  private refine(model: RodModel, hits: Int8Array, center: number): number {
    const own = model.cover[model.rod.index]!;
    let best = center;
    let bestScore = -Infinity;
    const step = this.options.searchStep;
    for (let c = center - REFINE_RANGE; c <= center + REFINE_RANGE; c += step) {
      let score = 0;
      for (let s = 0; s < this.samples; s++) {
        const hit = hits[s]!;
        if (hit < 0 || !(own.lo[s]! <= c && c <= own.hi[s]!)) {
          continue;
        }
        score += hit === 1 ? 1 : -MISS_WEIGHT;
      }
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

  private teamColored(frame: FrameData, i: number, color: Rgb, field: Rgb | null): boolean {
    const r = frame.data[i * 4]!;
    const g = frame.data[i * 4 + 1]!;
    const b = frame.data[i * 4 + 2]!;
    const distance = colorDistance(r, g, b, color);
    return (
      distance <= this.options.colorTolerance &&
      (!field || distance < colorDistance(r, g, b, field))
    );
  }

  /**
   * A rod is turned up when the team colour shows at rod height in front of and behind its
   * figures, where standing figures – projected like the camera sees them – would not be.
   */
  private raised(
    model: RodModel,
    frame: FrameData,
    color: Rgb,
    field: Rgb | null,
    figures: number[],
  ): boolean {
    const {step} = this.options;
    const half = this.profile.figure.chestWidth / 2 - step;
    let probes = 0;
    let found = 0;
    for (const center of figures) {
      const first = Math.max(0, Math.ceil((center - half) / step));
      const last = Math.min(this.samples - 1, Math.floor((center + half) / step));
      for (let s = first; s <= last; s++) {
        model.raisedCover.forEach((cover, j) => {
          const i = model.raisedPixels[s * RAISED_PROBES.length + j]!;
          // Where a standing figure would show as well, the probe tells nothing.
          if (i < 0 || (cover.lo[s]! <= center && center <= cover.hi[s]!)) {
            return;
          }
          probes++;
          if (this.teamColored(frame, i, color, field)) {
            found++;
          }
        });
      }
    }
    return probes >= MIN_RAISED_PROBES && found / probes >= RAISED_SHARE;
  }

  private centers(rod: Rod, offset: number): number[] {
    return rod.figures.map((y) => y + offset);
  }

  /** A figure counts as seen when a good part of the samples it should hide show its colour. */
  private seen(model: RodModel, hits: Int8Array, figures: number[]): boolean[] {
    const own = model.cover[model.rod.index]!;
    return figures.map((center) => {
      let expected = 0;
      let found = 0;
      for (let s = 0; s < this.samples; s++) {
        if (hits[s]! < 0 || !(own.lo[s]! <= center && center <= own.hi[s]!)) {
          continue;
        }
        expected++;
        if (hits[s] === 1) {
          found++;
        }
      }
      return expected > 0 && found / expected >= 0.3;
    });
  }
}
