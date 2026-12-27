import { BallPigment, onWarmSurface } from './ball-pigment';
import { colorDistance, isWhitish, luminance, type FrameData, type Rgb } from './color';
import type { Point } from './geometry';

export interface BallDetectorOptions {
  /** White ball: every RGB channel must reach this value. */
  minBrightness: number;
  /** White ball: maximum difference between the strongest and weakest channel. */
  maxSpread: number;
  /** Calibrated ball colour; replaces the white test when set. */
  ballColor?: Rgb;
  /** A known pitch is more reliable than an introductory broadcast frame. */
  surfaceColor?: Rgb;
  /** Frame pixels where a coloured emblem is printed on the field. */
  emblem?: Uint8Array;
  colorTolerance: number;
  /** Minimum brightness change against the learned background. */
  minContrast: number;
  /** Background learning rate per frame. */
  backgroundRate: number;
  /**
   * Learning rate for ball-coloured foreground. A resting ball stays visible for a while,
   * but a fixed feature that passes the shape checks cannot stay foreground indefinitely.
   */
  candidateRate: number;
  /** Frames to skip before learning the first background (camera exposure, stale frames). */
  warmupFrames: number;
}

/** Pieces at most this many radii long may continue under a mask (see `ballLike`). */
const HIDDEN_PIECE = 2.5;
/** Only near a recent prediction, weaker foreground contrast can support a detection. */
const TRACKED_CONTRAST_FACTOR = 0.6;
/** A line corner can fill the bounding box but lacks a solid core around its centre. */
const CORE_RADIUS = 0.55;
const MIN_CORE_FILL = 0.7;
/** The limits for white fit a turf at least this bright; darker areas are brightened to it. */
const LIT_TURF = 125;
/** Black turf stays dark in good light too. */
const MAX_GAIN = 1.5;
/** The turf brightness is measured once per square of this size (pixels). */
const GLARE_STEP = 4;
const STRONG_CANDIDATE = 1;
const WEAK_CANDIDATE = 2;
const VISITED = 4;
const DIRECTIONS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i * Math.PI) / 6;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

export const DEFAULT_BALL_OPTIONS: BallDetectorOptions = {
  minBrightness: 150,
  maxSpread: 70,
  colorTolerance: 45,
  minContrast: 35,
  backgroundRate: 0.03,
  candidateRate: 0.0015,
  warmupFrames: 3,
};

export interface Blob {
  x: number;
  y: number;
  area: number;
}

export interface BallCandidate extends Blob {
  /** Deviation from the expected ball size; zero is best. */
  sizeCost: number;
  strong: boolean;
}

/** A connected candidate region; its pixels are stored in `pixels[start, end)`. */
interface Fragment extends Blob {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  hasClearFieldPixel: boolean;
  hasStrongFieldPixel: boolean;
  start: number;
  end: number;
}

export interface BlobGroup<T extends Blob> extends Blob {
  parts: T[];
}

/**
 * Finds the ball as a bright blob that differs from a slowly learned background.
 * The background model hides static white things such as field markings or rod reflections.
 */
export class BallDetector {
  private readonly pigment: BallPigment;

  get detectedColor() {
    return this.pigment.detectedColor;
  }
  rejectColor(): void {
    this.pigment.rejectColor();
  }
  get warmPitch(): boolean {
    return this.pigment.warmPitch;
  }
  get redBall(): boolean {
    return this.pigment.red;
  }

  get pigmented(): boolean {
    return this.pigment.active;
  }

  private background: Float32Array | null = null;
  /** Factor that lifts dark areas to the limits for white. */
  private readonly gain: Float32Array;
  private readonly brightened: Uint8ClampedArray;
  /** Brightness of the turf where a lamp makes it as bright as a ball, zero elsewhere. */
  private readonly glare: Float32Array;
  private skipped = 0;
  private lightPitch = false;
  private previousRim: Point | null = null;
  private initialEdge: {point: Point; count: number} | null = null;
  /** A stationary disk partly behind a shaft without an observed approach. Never a tracker measurement. */
  get restingEdge(): Point | null {
    return this.initialEdge && this.initialEdge.count >= 3 ? this.initialEdge.point : null;
  }
  /** Confirmed partial outline in image coordinates, for rendering only. */
  partial: Point | null = null;
  private readonly candidates: Uint8Array;
  private readonly previous: Uint8Array;
  private readonly motion: Uint8Array;
  private movingPixels = 0;
  private readonly stack: Int32Array;
  /** Pixel indices of all fragments of the current frame. */
  private readonly pixels: Int32Array;

  constructor(
    private readonly width: number,
    private readonly height: number,
    /** 1 for visible playing field, 0 outside it or behind a rod and its margin. */
    private readonly fieldMask: Uint8Array,
    private readonly options: BallDetectorOptions = DEFAULT_BALL_OPTIONS,
    /** 1 at printed lines, 2 at dots, including the tolerance for calibration offsets. */
    private readonly fieldLines?: Uint8Array,
    private readonly teams?: readonly Rgb[],
  ) {
    this.pigment = new BallPigment(fieldMask, options.ballColor, teams, options.emblem);
    this.gain = new Float32Array(width * height).fill(1);
    this.brightened = new Uint8ClampedArray(width * height * 4);
    this.glare = new Float32Array(width * height);
    this.candidates = new Uint8Array(width * height);
    this.previous = new Uint8Array(width * height);
    this.motion = new Uint8Array(width * height);
    this.stack = new Int32Array(width * height);
    this.pixels = new Int32Array(width * height);
  }

  reset(): void {
    this.background = null;
    this.pigment.reset();
    this.initialEdge = null;
    this.partial = this.previousRim = null;
    this.skipped = 0;
    this.previous.fill(0);
    this.movingPixels = 0;
  }

  /**
   * @param expectedRadiusAt ball radius in frame pixels at a frame position; varies across the
   *        image when the table is filmed at an angle
   * @param predicted where the tracker expects the ball, in frame pixels
   * @param gate distance over which a blob gets extra preference for matching the prediction
   */
  detect(
    frame: FrameData,
    expectedRadiusAt: (x: number, y: number) => number,
    predicted: Point | null,
    gate: number,
  ): Blob | null {
    let best: Blob | null = null;
    let bestScore = Infinity;
    for (const { x, y, area, sizeCost, strong } of this.detectCandidates(
      frame,
      expectedRadiusAt,
      predicted,
    )) {
      const proximity = predicted
        ? Math.min(1, Math.hypot(x - predicted.x, y - predicted.y) / gate)
        : 0;
      const score = sizeCost + (strong ? 0 : 1) + proximity;
      if (score < bestScore) {
        bestScore = score;
        best = { x, y, area };
      }
    }
    return best;
  }

  /** Returns image evidence only; assigning it to the active track is the tracker's job. */
  detectCandidates(
    frame: FrameData,
    expectedRadiusAt: (x: number, y: number) => number,
    predicted: Point | null,
  ): BallCandidate[] {
    const priorEdge = this.initialEdge;
    this.initialEdge = null;
    const previous = this.previousRim;
    this.previousRim = this.partial = null;
    const n = this.width * this.height;
    if (!this.background) {
      if (this.skipped++ < this.options.warmupFrames) {
        return [];
      }
      const turf = this.measureTurf(frame.data, expectedRadiusAt);
      const data = this.lit(frame.data);
      this.background = this.initialBackground(data, turf);
      for (let i = 0; i < n; i++)
        this.previous[i] = Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
      return [];
    }

    const colored = this.pigment.find(frame, expectedRadiusAt, predicted, this.motion);
    if (colored) {
      this.movingPixels = this.pigment.movingPixels;
      if (!colored.length || !predicted)
        this.repeatEdge(this.pigment.split(frame, expectedRadiusAt), priorEdge);
      return colored;
    }
    const data = this.lit(frame.data);
    const bg = this.background;
    const { ballColor, minContrast, backgroundRate, candidateRate } = this.options;
    // Printed lines can swallow a whole resting ball in the initial background.
    // Test the footprint independently wherever the print mask overlaps white pixels.
    let disc: BallCandidate | null = null;
    let edge: Point | null = null;
    let ambiguous = false;
    this.movingPixels = 0;
    const localReach = predicted ? 2 * expectedRadiusAt(predicted.x, predicted.y) : 0;
    const localContrast = minContrast * TRACKED_CONTRAST_FACTOR;
    for (let i = 0; i < n; i++) {
      if (!this.fieldMask[i]) {
        this.candidates[i] = 0;
        continue;
      }
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      const lum = luminance(r, g, b);
      const min = Math.min(r, g, b);
      // A fast white ball can be much dimmer than a stationary one. Keep
      // transient changes separate: they are never enough to start a track alone.
      const moving =
        !ballColor && min >= 112 && min - this.previous[i]! >= 25 && Math.max(r, g, b) - min < 34;
      this.motion[i] = moving ? STRONG_CANDIDATE : 0;
      if (moving) this.movingPixels++;
      this.previous[i] = min;
      if (!ballColor && (this.fieldLines?.[i] || min > 200) && isWhitish(r, g, b, 150, 40)) {
        const x = i % this.width;
        const y = (i - x) / this.width;
        const radius = expectedRadiusAt(x, y);
        if (this.lightPitch && !this.previousRim && min > 200 && !this.fieldLines?.[i]) {
          const rim = this.crescent(data, x, y, radius);
          if (rim) {
            this.previousRim = rim;
            if (previous && Math.hypot(previous.x - rim.x, previous.y - rim.y) < 2 * radius) {
              this.partial = rim;
            }
          }
        }
        if (!predicted && !ambiguous && min >= 224 && this.fieldLines?.[i] === 1) {
          const point = this.diskAtMask(data, x, y, radius);
          if (point) {
            if (edge && Math.hypot(edge.x - point.x, edge.y - point.y) > radius) ambiguous = true;
            edge ??= point;
          }
        }
        const cost = this.discCost(data, x, y, radius);
        if (cost < (disc?.sizeCost ?? Infinity)) {
          disc = {
            x: x + 0.5,
            y: y + 0.5,
            area: Math.PI * radius ** 2,
            sizeCost: cost,
            strong: true,
          };
        }
      }
      const contrast = ballColor
        ? Math.abs(lum - bg[i]!)
        : lum - Math.max(bg[i]!, this.glare[i]!);
      let candidate = 0;
      if (contrast >= localContrast && this.ballColored(r, g, b)) {
        if (contrast >= minContrast) {
          candidate = STRONG_CANDIDATE;
        } else if (
          predicted &&
          !this.fieldLines?.[i] &&
          Math.hypot(
            (i % this.width) + 0.5 - predicted.x,
            Math.floor(i / this.width) + 0.5 - predicted.y,
          ) <= localReach
        ) {
          candidate = WEAK_CANDIDATE;
        }
      }
      this.candidates[i] = candidate;
      bg[i]! += (lum - bg[i]!) * (candidate ? candidateRate : backgroundRate);
    }

    const matches: BallCandidate[] = [];
    for (const group of mergeFragments([...this.fragments()], expectedRadiusAt)) {
      const radius = expectedRadiusAt(group.x, group.y);
      const expectedArea = Math.PI * radius * radius;
      if (
        !group.parts.some((part) => part.hasClearFieldPixel) ||
        !this.ballLike(group, radius, expectedArea) ||
        !this.hasSolidCore(group, radius, data) ||
        (!ballColor && onWarmSurface(frame, group, radius))
      ) {
        // Rejected highlights and uncovered lines would otherwise stay "new" for a long time.
        this.learn(group.parts, data);
        continue;
      }
      // When a figure uncovers a printed dot, its bright edge can extend beyond
      // the marking mask. Such a small patch may support an existing track only.
      const onDot = this.fieldLines?.[Math.floor(group.y) * this.width + Math.floor(group.x)] === 2;
      if (!ballColor && radius >= 2.4 && (!onDot || group.area >= expectedArea / 3)) {
        const near =
          predicted && Math.hypot(group.x - predicted.x, group.y - predicted.y) < 2 * radius;
        // A blurred shot spreads light over a larger footprint. Preserve it
        // only if a moving foreground was already being tracked.
        const streak =
          !!predicted &&
          group.area > expectedArea * 1.1 &&
          group.parts.some((part) => {
            if (part.area < expectedArea / 2) return false;
            let moving = 0;
            for (let i = part.start; i < part.end; i++) {
              if (this.motion[this.pixels[i]!]) moving++;
            }
            return moving > part.area / 2;
          });
        if (!this.whiteRim(data, group, radius, !!near, onDot, streak)) continue;
      }
      matches.push({
        x: group.x,
        y: group.y,
        area: group.area,
        sizeCost: Math.abs(Math.log(group.area / expectedArea)),
        strong:
          (!onDot || group.area >= expectedArea / 3) &&
          group.parts.some((part) => part.hasStrongFieldPixel),
      });
    }
    if (
      disc &&
      !matches.some(
        (p) => p.strong && Math.hypot(p.x - disc!.x, p.y - disc!.y) < expectedRadiusAt(p.x, p.y),
      )
    ) {
      matches.push(disc);
    }
    if (!matches.length && !ambiguous) this.repeatEdge(edge, priorEdge);
    return matches;
  }

  private repeatEdge(edge: Point | null, prior: {point: Point; count: number} | null): void {
    if (!edge) return;
    const same = prior && Math.hypot(edge.x - prior.point.x, edge.y - prior.point.y) <= 1.5;
    this.initialEdge = {point: edge, count: same ? prior.count + 1 : 1};
  }

  /**
   * A shaft and a painted line crossing the two rings can hide a resting ball
   * in the initial background. Look perpendicular to the local mask boundary
   * for a broad white cap with turf on both sides, narrowing towards its tip.
   * Keep this separate from the motion detector even after repeated sightings.
   */
  private diskAtMask(data: Uint8ClampedArray, x: number, y: number, r: number): Point | null {
    if (r < 3 || Math.min(x, y, this.width - 1 - x, this.height - 1 - y) < 1.5 * r) return null;
    const white = (i: number, threshold: number) =>
      isWhitish(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, threshold, 36);
    for (const [dx, dy] of DIRECTIONS) {
      const at = (depth: number, across = 0) =>
        (y + Math.round((depth * dy + across * dx) * r)) * this.width +
        x + Math.round((depth * dx - across * dy) * r);
      if (this.fieldMask[at(0.3)] || this.fieldMask[at(0.8)] || !this.fieldMask[at(-0.5)]) continue;
      if (!white(at(-0.5), 185) || !white(at(0.3), 205) || !white(at(0.55), 175)) continue;
      if (![-1, 1].every((sign) =>
        white(at(0, sign * 0.55), 195) && white(at(-0.3, sign * 0.35), 195) &&
        !white(at(0, sign * 1.1), 135) && !white(at(-0.5, sign * 0.9), 145)
      )) continue;
      return {x: x + 0.5 + dx * 0.4 * r, y: y + 0.5 + dy * 0.4 * r};
    }
    return null;
  }

  /** Dim, transient streaks. The caller must confirm their motion across frames. */
  streaks(radiusAt: (x: number, y: number) => number): Blob[] {
    if (this.movingPixels < 4) return [];
    return mergeFragments([...this.fragments(this.motion)], radiusAt).filter((g) => {
      const r = radiusAt(g.x, g.y);
      return g.area >= Math.max(4, 0.2 * Math.PI * r * r) && g.area <= 3 * Math.PI * r * r;
    });
  }

  /** Green turf can be bright enough to pass an absolute white threshold.
   * Check support around the candidate against the local pitch brightness.
   * A narrow line or spot cannot fill both sides of the projected disk. */
  private whiteRim(
    data: Uint8ClampedArray,
    p: Point,
    radius: number,
    near: boolean,
    dot: boolean,
    streak: boolean,
  ): boolean {
    let rim = 0;
    let bright = 0;
    let surrounding = 0;
    let print = false;
    for (const [dx, dy] of DIRECTIONS) {
      const x = Math.floor(p.x + dx * radius * (dot ? 0.87 : 0.76));
      const y = Math.floor(p.y + dy * radius * (dot ? 0.87 : 0.76));
      if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
      if (this.fieldLines?.[y * this.width + x]) print = true;
      const j = 4 * (y * this.width + x);
      const min = Math.min(data[j]!, data[j + 1]!, data[j + 2]!);
      if (isWhitish(data[j]!, data[j + 1]!, data[j + 2]!, 140, 50)) {
        rim++;
        if (min >= 170) bright++;
      }
      const u = Math.floor(p.x + dx * radius * 1.5);
      const v = Math.floor(p.y + dy * radius * 1.5);
      if (u < 0 || v < 0 || u >= this.width || v >= this.height) continue;
      const k = 4 * (v * this.width + u);
      if (Math.min(data[k]!, data[k + 1]!, data[k + 2]!) >= 110) surrounding++;
    }
    // A cross or an arc can extend beyond the calibrated mask. A single
    // unmarked centre pixel doesn't make the rim independent of the paint.
    if (dot || (this.lightPitch && print && !streak)) return bright >= 8;
    const support = this.lightPitch && !streak && surrounding >= 4 ? bright : rim;
    return support >= (near || !this.lightPitch ? 5 : 7);
  }

  /** A white crescent beside a coloured figure is only evidence for the
   * display. Require a compact bright patch away from the printed lines. */
  private crescent(data: Uint8ClampedArray, x: number, y: number, radius: number): Point | null {
    if (!this.teams?.length || radius < 2.5) return null;
    const margin = Math.ceil(2 * radius);
    if (x < margin || y < margin || x >= this.width - margin || y >= this.height - margin)
      return null;
    let white = 0,
      figure = 0,
      sumX = 0,
      sumY = 0,
      fx = 0,
      fy = 0;
    for (let dy = -margin; dy <= margin; dy++) {
      for (let dx = -margin; dx <= margin; dx++) {
        const d = dx * dx + dy * dy;
        if (d > 4 * radius * radius) continue;
        const i = (y + dy) * this.width + x + dx;
        const j = i * 4;
        const r = data[j]!,
          g = data[j + 1]!,
          b = data[j + 2]!;
        if (isWhitish(r, g, b, 180, 48)) {
          if (this.fieldLines?.[i] || !this.fieldMask[i]) return null;
          white++;
          sumX += dx;
          sumY += dy;
        } else if (
          d <= radius * radius &&
          Math.max(r, g, b) - Math.min(r, g, b) > 40 &&
          this.teams.some((c) => colorDistance(r, g, b, c) < 36)
        ) {
          figure++;
          fx += dx;
          fy += dy;
        }
      }
    }
    const area = Math.PI * radius * radius;
    if (white < area * 0.16 || white > area * 0.66 || figure < area * 0.18) return null;
    const cx = x + 0.5 + (sumX / white + fx / figure) / 2;
    const cy = y + 0.5 + (sumY / white + fy / figure) / 2;
    for (const [dx, dy] of DIRECTIONS) {
      const u = Math.floor(cx + dx * radius * 1.52);
      const v = Math.floor(cy + dy * radius * 1.52);
      if (u < 0 || v < 0 || u >= this.width || v >= this.height) return null;
      const j = 4 * (v * this.width + u);
      if (isWhitish(data[j]!, data[j + 1]!, data[j + 2]!, 170, 45)) return null;
    }
    return { x: cx, y: cy };
  }

  /** Sample two concentric rings in units of the local projected radius. Lines
   * are too narrow to fill the inner ring, larger white surfaces fill both. */
  private discCost(data: Uint8ClampedArray, x: number, y: number, radius: number): number {
    const margin = Math.ceil(1.7 * radius);
    if (
      radius < 2 ||
      x < margin ||
      y < margin ||
      x >= this.width - margin ||
      y >= this.height - margin
    )
      return Infinity;
    // A solid centre separates the ball from printed line corners or a patterned token.
    const core = Math.max(1, Math.round(radius * 0.3));
    for (let dy = -core; dy <= core; dy++) {
      for (let dx = -core; dx <= core; dx++) {
        const j = ((y + dy) * this.width + x + dx) * 4;
        if (!isWhitish(data[j]!, data[j + 1]!, data[j + 2]!, 150, 40)) return Infinity;
      }
    }
    // A round spot can also have a solid centre. Require evidence closer
    // to the perimeter than on narrow lines where the ball blends into print.
    const dot = this.fieldLines?.[y * this.width + x] === 2;
    const innerRadius = radius * (dot ? 0.84 : 0.77);
    let hits = 0,
      clear = 0,
      spill = 0,
      contrast = 0,
      bright = 0,
      lightPitch = 0;
    for (const [dx, dy] of DIRECTIONS) {
      const inner =
        (y + Math.round(innerRadius * dy)) * this.width + x + Math.round(innerRadius * dx);
      const outer =
        (y + Math.round(1.38 * radius * dy)) * this.width + x + Math.round(1.38 * radius * dx);
      const j = inner * 4,
        k = outer * 4;
      // Near a rod its safety margin can hide the rim of a full disk.
      // Keep the centre on the field and require most of the disk in clear view.
      if (isWhitish(data[j]!, data[j + 1]!, data[j + 2]!, 135, 40)) {
        hits++;
        if (Math.min(data[j]!, data[j + 1]!, data[j + 2]!) >= 168) bright++;
        if (this.fieldMask[inner]) clear++;
      }
      if (isWhitish(data[k]!, data[k + 1]!, data[k + 2]!, 140, 50)) spill++;
      if (Math.min(data[k]!, data[k + 1]!, data[k + 2]!) >= 110) lightPitch++;
      contrast += data[j + 1]! - data[k + 1]!;
    }
    if (
      hits < 11 ||
      (this.lightPitch &&
        (lightPitch >= 4 || this.fieldLines?.[y * this.width + x]) &&
        bright < 10) ||
      clear < 7 ||
      // Lines lead away from a ball, but a spot stands alone: more white is lamp glare.
      spill > (dot ? 2 : 4) ||
      contrast < 12 * 32 ||
      onWarmSurface({ width: this.width, height: this.height, data }, { x, y }, radius)
    )
      return Infinity;
    return 0.15 + (12 - hits + spill) / 16;
  }

  /**
   * The first frame becomes the background, except for ball-coloured pixels off the printed
   * lines: a ball already lying on the table would otherwise vanish into the background until it
   * moves. They get the typical field brightness instead, or that of their surroundings where a lamp
   * reflects on the field.
   */
  private initialBackground(data: Uint8ClampedArray, turf: Float32Array): Float32Array {
    const n = this.width * this.height;
    const background = new Float32Array(n);
    const ball = new Uint8Array(n);
    const histogram = new Uint32Array(256);
    const unlit = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      background[i] = luminance(r, g, b);
      if (!this.fieldMask[i]) {
        continue;
      }
      if (this.ballColored(r, g, b) && !this.fieldLines?.[i]) {
        ball[i] = 1;
      } else {
        histogram[Math.min(255, Math.round(background[i]!))]!++;
        unlit[Math.min(255, Math.round(background[i]! / this.gain[i]!))]!++;
      }
    }
    const field = median(histogram);
    // On a shaded pitch a real ball near a light post can be much dimmer
    // than the post itself. Reserve the bright-rim test for turf that is light without the gain.
    const c = this.options.surfaceColor;
    const surface = c ? luminance(c.r, c.g, c.b) : median(unlit);
    this.lightPitch = surface + this.options.minContrast >= this.options.minBrightness;
    for (let i = 0; i < n; i++) if (ball[i]) background[i] = Math.max(field, turf[i]!);
    return background;
  }

  /** Sets up glare and gain. Turf appears from under a moving figure too, so they cover all of it. */
  private measureTurf(
    data: Uint8ClampedArray,
    expectedRadiusAt: (x: number, y: number) => number,
  ): Float32Array {
    const lit = new Float32Array(this.gain.length);
    for (let y = 0; y < this.height; y += GLARE_STEP)
      for (let x = 0; x < this.width; x += GLARE_STEP) {
        const turf = this.turfAround(data, x, y, expectedRadiusAt(x, y));
        const gain =
          turf && !this.options.ballColor ? Math.min(MAX_GAIN, Math.max(1, LIT_TURF / turf)) : 1;
        for (let v = y; v < Math.min(this.height, y + GLARE_STEP); v++)
          for (let u = x; u < Math.min(this.width, x + GLARE_STEP); u++) {
            const i = v * this.width + u;
            lit[i] = turf * gain;
            this.gain[i] = gain;
            this.glare[i] = turf >= this.options.minBrightness ? turf : 0;
          }
      }
    return lit;
  }

  private lit(data: Uint8ClampedArray): Uint8ClampedArray {
    if (this.options.ballColor) return data;
    // Clamped arrays limit the product to 255.
    const { gain, brightened } = this;
    for (let i = 0, j = 0; i < gain.length; i++, j += 4) {
      const factor = gain[i]!;
      brightened[j] = data[j]! * factor;
      brightened[j + 1] = data[j + 1]! * factor;
      brightened[j + 2] = data[j + 2]! * factor;
    }
    return brightened;
  }

  /** Brightness of the lit turf around a point, without shafts, printed lines and shadows. */
  private turfAround(data: Uint8ClampedArray, x: number, y: number, radius: number): number {
    const seen: number[] = [];
    for (const [dx, dy] of DIRECTIONS)
      for (const far of [2, 3, 4]) {
        const u = Math.round(x + far * radius * dx);
        const v = Math.round(y + far * radius * dy);
        if (u < 0 || v < 0 || u >= this.width || v >= this.height) continue;
        const j = v * this.width + u;
        if (this.fieldMask[j] && !this.fieldLines?.[j])
          seen.push(luminance(data[j * 4]!, data[j * 4 + 1]!, data[j * 4 + 2]!));
      }
    return seen.length < 8 ? 0 : seen.sort((a, b) => a - b)[Math.floor(seen.length * 0.8)]!;
  }

  private ballColored(r: number, g: number, b: number): boolean {
    const { ballColor, colorTolerance, minBrightness, maxSpread } = this.options;
    return ballColor
      ? colorDistance(r, g, b, ballColor) <= colorTolerance
      : isWhitish(r, g, b, minBrightness, maxSpread);
  }

  /**
   * Size and shape of a ball, also when it is split by a field line or half hidden (compact and
   * about half a ball wide) or blurred into a streak (long, but a full ball wide). Pieces of
   * field lines are long and thin, line corners fill little of their bounding box.
   */
  private ballLike(group: BlobGroup<Fragment>, radius: number, expectedArea: number): boolean {
    // Motion blur stretches a fast ball into a streak, hence the generous upper bound.
    if (group.area < Math.max(3, expectedArea * 0.2) || group.area > expectedArea * 6) {
      return false;
    }
    const minX = Math.min(...group.parts.map((p) => p.minX));
    const maxX = Math.max(...group.parts.map((p) => p.maxX));
    const minY = Math.min(...group.parts.map((p) => p.minY));
    const maxY = Math.max(...group.parts.map((p) => p.maxY));
    let w = maxX - minX + 1;
    let h = maxY - minY + 1;
    // A ball passing a rod is cut by the rod's mask – more so when the mask sits a little off, as
    // a calibration does by a pixel or two. A compact, ball-wide piece that ends at the masks counts
    // as hidden there, up to a ball's size; long thin pieces (highlights along a rod) do not.
    if (Math.max(w, h) <= HIDDEN_PIECE * radius) {
      const limit = Math.ceil(2 * radius);
      h = Math.min(
        2 * radius,
        h +
          this.hiddenRows(minX, maxX, minY - 1, -1, limit) +
          this.hiddenRows(minX, maxX, maxY + 1, 1, limit),
      );
      w = Math.min(
        2 * radius,
        w +
          this.hiddenColumns(minY, maxY, minX - 1, -1, limit) +
          this.hiddenColumns(minY, maxY, maxX + 1, 1, limit),
      );
    }
    const minSide = Math.min(w, h);
    const elongated = Math.max(w, h) / minSide > 2.5;
    // Fill is measured against the visible pixels only: a ball under a rod loses a strip to the
    // rod mask but is still a ball.
    let visible = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (this.fieldMask[y * this.width + x]) {
          visible++;
        }
      }
    }
    return minSide >= (elongated ? 1.4 : 0.9) * radius && group.area / Math.max(1, visible) >= 0.35;
  }

  private hasSolidCore(
    group: BlobGroup<Fragment>,
    radius: number,
    data: Uint8ClampedArray,
  ): boolean {
    const r = radius * CORE_RADIUS;
    const r2 = r * r;
    const inCore = (x: number, y: number) =>
      (x + 0.5 - group.x) ** 2 + (y + 0.5 - group.y) ** 2 <= r2;
    const x0 = Math.max(0, Math.ceil(group.x - r - 0.5));
    const x1 = Math.min(this.width - 1, Math.floor(group.x + r - 0.5));
    const y0 = Math.max(0, Math.ceil(group.y - r - 0.5));
    const y1 = Math.min(this.height - 1, Math.floor(group.y + r - 0.5));
    let visible = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * this.width + x;
        if (!this.fieldMask[i] || !inCore(x, y)) {
          continue;
        }
        // A ball over a line may have no contrast where it covers the already-bright print.
        if (
          this.fieldLines?.[i] &&
          !this.candidates[i] &&
          this.ballColored(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!)
        ) {
          continue;
        }
        visible++;
      }
    }

    let filled = 0;
    for (const { start, end } of group.parts) {
      for (let k = start; k < end; k++) {
        const i = this.pixels[k]!;
        if (inCore(i % this.width, Math.floor(i / this.width))) {
          filled++;
        }
      }
    }
    return filled >= visible * MIN_CORE_FILL;
  }

  /** Rows from `y` on (in direction `step`) that the masks hide between minX and maxX, up to `limit`. */
  private hiddenRows(minX: number, maxX: number, y: number, step: number, limit: number): number {
    let rows = 0;
    for (; rows < limit && y >= 0 && y < this.height; y += step, rows++) {
      for (let x = minX; x <= maxX; x++) {
        if (this.fieldMask[y * this.width + x]) {
          return rows;
        }
      }
    }
    return rows;
  }

  private hiddenColumns(
    minY: number,
    maxY: number,
    x: number,
    step: number,
    limit: number,
  ): number {
    let columns = 0;
    for (; columns < limit && x >= 0 && x < this.width; x += step, columns++) {
      for (let y = minY; y <= maxY; y++) {
        if (this.fieldMask[y * this.width + x]) {
          return columns;
        }
      }
    }
    return columns;
  }

  private learn(parts: Fragment[], data: Uint8ClampedArray): void {
    const bg = this.background!;
    const rate = this.options.backgroundRate;
    for (const part of parts) {
      for (let k = part.start; k < part.end; k++) {
        const i = this.pixels[k]!;
        const lum = luminance(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
        bg[i]! += (lum - bg[i]!) * rate;
      }
    }
  }

  /** 4-connected components of the candidate mask. Consumes the mask. */
  private *fragments(candidates = this.candidates): Generator<Fragment> {
    const { width, height, stack, pixels, fieldLines } = this;
    const unvisited = (i: number) => candidates[i]! > 0 && candidates[i]! < VISITED;
    let stored = 0;
    for (let seed = 0; seed < candidates.length; seed++) {
      if (!unvisited(seed)) {
        continue;
      }
      let top = 0;
      stack[top++] = seed;
      candidates[seed]! |= VISITED;
      const start = stored;
      let sx = 0;
      let sy = 0;
      let minX = width;
      let maxX = 0;
      let minY = height;
      let maxY = 0;
      let hasClearFieldPixel = false;
      let hasStrongFieldPixel = false;
      while (top > 0) {
        const i = stack[--top]!;
        pixels[stored++] = i;
        if (!fieldLines?.[i]) {
          hasClearFieldPixel = true;
          hasStrongFieldPixel ||= candidates[i] === (STRONG_CANDIDATE | VISITED);
        }
        const x = i % width;
        const y = (i - x) / width;
        sx += x;
        sy += y;
        if (x < minX) {
          minX = x;
        }
        if (x > maxX) {
          maxX = x;
        }
        if (y < minY) {
          minY = y;
        }
        if (y > maxY) {
          maxY = y;
        }
        if (x > 0 && unvisited(i - 1)) {
          candidates[i - 1]! |= VISITED;
          stack[top++] = i - 1;
        }
        if (x < width - 1 && unvisited(i + 1)) {
          candidates[i + 1]! |= VISITED;
          stack[top++] = i + 1;
        }
        if (y > 0 && unvisited(i - width)) {
          candidates[i - width]! |= VISITED;
          stack[top++] = i - width;
        }
        if (y < height - 1 && unvisited(i + width)) {
          candidates[i + width]! |= VISITED;
          stack[top++] = i + width;
        }
      }
      const area = stored - start;
      yield {
        x: sx / area + 0.5,
        y: sy / area + 0.5,
        area,
        minX,
        maxX,
        minY,
        maxY,
        hasClearFieldPixel,
        hasStrongFieldPixel,
        start,
        end: stored,
      };
    }
  }
}

/**
 * A white ball rolling over a white field line has no contrast where it covers the line, so it
 * falls apart into pieces. Pieces closer than about a ball diameter are joined again; the
 * area-weighted centre then lies close to the true ball centre.
 */
export function mergeFragments<T extends Blob>(
  blobs: T[],
  expectedRadiusAt: (x: number, y: number) => number,
): BlobGroup<T>[] {
  const groups: BlobGroup<T>[] = [];
  for (const blob of [...blobs].sort((a, b) => b.area - a.area)) {
    const reach = 1.6 * expectedRadiusAt(blob.x, blob.y);
    const group = groups.find((g) => Math.hypot(g.x - blob.x, g.y - blob.y) < reach);
    if (!group) {
      groups.push({ x: blob.x, y: blob.y, area: blob.area, parts: [blob] });
      continue;
    }
    const area = group.area + blob.area;
    group.x = (group.x * group.area + blob.x * blob.area) / area;
    group.y = (group.y * group.area + blob.y * blob.area) / area;
    group.area = area;
    group.parts.push(blob);
  }
  return groups;
}

/** Median value of a histogram over 0..255. */
function median(histogram: Uint32Array): number {
  const total = histogram.reduce((sum, count) => sum + count, 0);
  let seen = 0;
  for (let value = 0; value < histogram.length; value++) {
    seen += histogram[value]!;
    if (seen * 2 >= total) {
      return value;
    }
  }
  return 0;
}
