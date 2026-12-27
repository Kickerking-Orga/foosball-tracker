import type {BallCandidate} from './ball-detector';
import {colorDistance, warmTint, type FrameData, type Rgb} from './color';
import type {Point} from './geometry';

// Use channel differences instead of brightness. A rolling ball is often as
// bright as the pitch, and darkens under the feet and rods.
const YELLOW = 1;
const RED = 2;

function pigment(r: number, g: number, b: number): number {
  if (r < 100) return 0;
  // Strong yellow leaves room from greenish to orange balls. Only dark wood comes close.
  if (
    g - b > STRONG * r &&
    r - b > PALE * r &&
    r - g < (r > 200 ? 0.3 : 0.22) * r &&
    (r - g >= -17 || r >= 140)
  )
    return YELLOW;
  if (r < 115) return 0;
  if (r - g > 44 && r - b > 56 && g - b < 0.85 * (r - g) && g > 38) return RED;
  if (r >= 129 && g - b > 34 && r - b > 45 && r - g >= -17 && r - g < 51) {
    return YELLOW;
  }
  return 0;
}

/** Green minus blue in relation to red: lowest value of a yellow ball. */
const PALE = 0.33;
const STRONG = 0.42;

const directions = Array.from({length: 16}, (_, i) => {
  const angle = (i * Math.PI) / 8;
  return {x: Math.cos(angle), y: Math.sin(angle)};
});

/** A coin or a ball held above the field can match the shape test. A surrounding
 * patch of warm, reddish pixels is evidence for a hand rather than the pitch. */
export function onWarmSurface({width, height, data}: FrameData, p: Point, radius: number): boolean {
  let warm = 0;
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    const x = Math.floor(p.x + Math.cos(angle) * radius * 1.65);
    const y = Math.floor(p.y + Math.sin(angle) * radius * 1.65);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const j = (y * width + x) * 4;
    if (data[j]! - data[j + 1]! > 18 && data[j + 1]! - data[j + 2]! > 6) warm++;
  }
  return warm >= 4;
}

/** A colour sample restricts the search. Without one, wait for a repeated
 * circular patch in a colour distinct from both teams before changing modes. */
export class BallPigment {
  private readonly pixels: Uint8Array;
  private readonly candidates: Int32Array;
  /** Number of coloured pixels on the visible field, listed in `candidates`. */
  private seeds = 0;
  private readonly faint: number[] = [];
  private bounds?: {left: number; right: number; top: number; bottom: number};
  private readonly printed: Uint8Array;
  private clearDisk?: {x: number; y: number; excludeSquared: number};
  private readonly previousRed: Int16Array;
  private readonly previousGold: Int16Array;
  private ready = false;
  private warm = false;
  /** No yellow ball after all. A weaker tint is then enough to expect yellow light. */
  private yellowLight = false;

  get warmPitch(): boolean {
    return this.warm;
  }
  movingPixels = 0;
  private readonly enabled: boolean;
  private readonly explicit: number;
  private readonly excluded = new Set<number>();
  private mode = 0;
  private pending = 0;
  private count = 0;
  private lost = 0;
  /** Mean of green minus blue at the centre of clearly visible yellow balls. */
  private chroma = 0;
  /** The same in relation to the red channel, which does not depend on the light. */
  private depth = 0;
  detectedColor?: Rgb;
  private previous: Point | null = null;

  constructor(
    private readonly mask: Uint8Array,
    private readonly reference?: Rgb,
    private readonly teams: readonly Rgb[] = [],
    private readonly emblem?: Uint8Array,
  ) {
    this.pixels = new Uint8Array(mask.length);
    this.candidates = new Int32Array(mask.length);
    this.printed = new Uint8Array(mask.length);
    this.previousRed = new Int16Array(mask.length);
    this.previousGold = new Int16Array(mask.length);
    this.explicit = reference ? pigment(reference.r, reference.g, reference.b) : 0;
    this.enabled = !reference || !!this.explicit;
    for (const team of teams) {
      const hue = pigment(team.r, team.g, team.b);
      // Cream legs or a shirt in shadow are no reason to rule out a yellow ball.
      if (hue === RED) this.excluded.add(RED);
      if (team.r > 90 && team.g - team.b > PALE * team.r) this.excluded.add(YELLOW);
      if (
        team.r > team.g + 42 &&
        team.r > team.b + 50 &&
        team.g - team.b < 0.85 * (team.r - team.g)
      )
        this.excluded.add(RED);
    }
    this.reset();
  }

  reset(): void {
    this.printed.fill(0);
    this.clearDisk = undefined;
    this.ready = false;
    this.warm = false;
    this.mode = this.explicit;
    this.detectedColor = undefined;
    this.lost = this.chroma = this.depth = 0;
    if (this.explicit === YELLOW) {
      const {r, g, b} = this.reference!;
      this.depth = (g - b) / r;
    }
    this.pending = this.count = 0;
    this.previous = null;
  }

  /** What was taken for a coloured ball is something else, such as the figures or yellow light. */
  rejectColor(): void {
    if (this.explicit || !this.mode) return;
    this.excluded.add(this.mode);
    this.yellowLight = this.mode === YELLOW;
    this.reset();
  }

  get red(): boolean {
    return this.mode === RED;
  }

  get active(): boolean {
    return this.mode !== 0 || this.warmPitch;
  }

  /** Null keeps the neutral/other-colour detector active. An empty list means
   * a coloured ball was established but there is currently no visible ball. */
  find(
    frame: FrameData,
    radiusAt: (x: number, y: number) => number,
    predicted: Point | null,
    motion: Uint8Array,
  ): BallCandidate[] | null {
    if (!this.enabled) return null;
    const {width: w, height: h, data} = frame;
    this.faint.length = 0;
    const seeds = (this.seeds = this.classify(frame, motion, predicted, radiusAt));
    const area = Math.PI * radiusAt(w / 2, h / 2) ** 2;
    // Chroma subsampling can wash the edges of a fast yellow streak into
    // green turf. Supplement only a small moving core, after classifying the
    // sharp disk so these weaker pixels cannot create a ball on their own.
    if (
      this.movingPixels >= 4 &&
      this.movingPixels < area &&
      this.movingPixels + this.faint.length <= 3 * area
    ) {
      for (const i of this.faint) motion[i] = 1;
      this.movingPixels += this.faint.length;
    }
    // A hand crossing the table displaces several ball areas at once. Its
    // motion must not be joined into a shot, even when individual edges fit.
    if (this.movingPixels > 3 * area) this.movingPixels = 0;
    this.ready = true;
    let {best, bestHue} = this.bestDisk(frame, seeds, radiusAt, predicted);
    if (
      this.explicit === YELLOW &&
      this.teams.length &&
      predicted &&
      seeds >= 4 &&
      (!best || best.sizeCost > 0.37)
    ) {
      const rim = this.twoEdges(frame, predicted, radiusAt(predicted.x, predicted.y));
      if (rim) {
        best = rim;
        bestHue = YELLOW;
      }
    }
    if (!this.mode) {
      if (
        !best ||
        best.sizeCost > (this.warmPitch ? 0.65 : 0.47) ||
        // Fingertips have the hue of a red ball.
        (!this.warmPitch && onWarmSurface(frame, best, radiusAt(best.x, best.y)))
      ) {
        this.previous = null;
        this.count = 0;
        return this.warmPitch ? [] : null;
      }
      const continuous =
        this.previous &&
        this.pending === bestHue &&
        Math.hypot(this.previous.x - best.x, this.previous.y - best.y) <
          6 * radiusAt(best.x, best.y);
      this.count = continuous ? this.count + 1 : 1;
      this.previous = best;
      this.pending = bestHue;
      if (this.count < 3) return this.warmPitch ? [] : null;
      this.mode = bestHue;
      const j = 4 * (Math.floor(best.y) * w + Math.floor(best.x));
      this.detectedColor = {r: data[j]!, g: data[j + 1]!, b: data[j + 2]!};
    }
    this.clearDisk =
      best && bestHue === RED && best.sizeCost < 0.4
        ? {x: best.x, y: best.y, excludeSquared: (4 * radiusAt(best.x, best.y)) ** 2}
        : undefined;
    if (best) {
      this.lost = 0;
      if (bestHue === YELLOW && best.sizeCost < 0.3) {
        const j = 4 * (Math.floor(best.y) * w + Math.floor(best.x));
        const chroma = data[j + 1]! - data[j + 2]!;
        const weight = !this.chroma ? 1 : chroma > this.chroma ? 0.2 : 0.03;
        this.chroma += (chroma - this.chroma) * weight;
        this.depth += (chroma / data[j]! - this.depth) * weight;
      }
    }
    // A white leg must not become the ball while a yellow one is only held out of sight.
    else if (!this.explicit && ++this.lost > (this.chroma ? 150 : 20)) this.reset();
    return best ? [best] : [];
  }

  /** A figure can split a yellow disk into two narrow strips. Recover
   * only beside an actual approach, when both sides support the same
   * centre, the interior is occluded and no large yellow area surrounds it. */
  private twoEdges(frame: FrameData, p: Point, r: number): BallCandidate | undefined {
    if (r < 2 || !Number.isFinite(r)) return;
    const {width: w, height: h} = frame;
    const margin = Math.ceil(1.75 * r);
    const step = Math.ceil(0.9 * r);
    let best: BallCandidate | undefined,
      score = -Infinity;
    for (
      let y = Math.max(margin, Math.floor(p.y) - step);
      y <= Math.min(h - margin - 1, Math.floor(p.y) + step);
      y++
    ) {
      for (
        let x = Math.max(margin, Math.floor(p.x) - step);
        x <= Math.min(w - margin - 1, Math.floor(p.x) + step);
        x++
      ) {
        const i = y * w + x;
        if (!this.mask[i] || this.pixels[i] === YELLOW) continue;
        let inside = 0,
          pairs = 0,
          outside = 0;
        for (let k = 0; k < 8; k++) {
          const {x: dx, y: dy} = directions[k]!;
          const near = Math.round(dx * 0.77 * r) + Math.round(dy * 0.77 * r) * w;
          const far = Math.round(dx * 1.6 * r) + Math.round(dy * 1.6 * r) * w;
          const a = this.pixels[i + near] === YELLOW,
            b = this.pixels[i - near] === YELLOW;
          pairs += Number(a && b);
          inside += Number(a) + Number(b);
          outside +=
            Number(this.pixels[i + far] === YELLOW) + Number(this.pixels[i - far] === YELLOW);
        }
        if (pairs < 2 || inside < 6 || outside > 2) continue;
        if (!this.isFigure(frame.data, 4 * i)) continue;
        const quality =
          inside + 2 * pairs - 3 * outside - Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) / r;
        if (quality > score) {
          best = {x: x + 0.5, y: y + 0.5, area: Math.PI * r * r, sizeCost: 0.57, strong: false};
          score = quality;
        }
      }
    }
    return best;
  }

  private searchBounds(w: number, h: number) {
    const map = this.pixels;
    // Include a rim around the playable area for the outer-ring test.
    let left = w,
      right = 0,
      top = h,
      bottom = 0;
    for (let i = 0; i < map.length; i++)
      if (this.mask[i]) {
        const x = i % w,
          y = (i - x) / w;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    const pad = Math.ceil(Math.max(w, h) * 0.06);
    return {
      left: Math.max(0, left - pad),
      right: Math.min(w - 1, right + pad),
      top: Math.max(0, top - pad),
      bottom: Math.min(h - 1, bottom + pad),
    };
  }

  private classify(
    {width: w, height: h, data}: FrameData,
    motion: Uint8Array,
    predicted: Point | null,
    radiusAt: (x: number, y: number) => number,
  ): number {
    const map = this.pixels;
    const reference = this.reference;
    const pale = Math.max(PALE, 0.55 * this.depth);
    // Blur on the pitch and shade weaken the colour. Allow more of both where the ball should be.
    const shade = this.depth || Infinity;
    const reach = predicted ? 4 * radiusAt(predicted.x, predicted.y) : 0;
    const expected = (x: number, y: number) =>
      !!predicted && Math.abs(x - predicted.x) < reach && Math.abs(y - predicted.y) < reach;
    this.movingPixels = 0;
    motion.fill(0);
    if (!this.explicit) {
      // Tungsten lighting also tints white markings and the playing surface.
      let count = 0,
        tinted = 0;
      for (let i = 0; i < map.length; i += 13)
        if (this.mask[i]) {
          const j = 4 * i;
          if (warmTint(data[j]!, data[j + 1]!, data[j + 2]!)) tinted++;
          count++;
        }
      const warm = tinted > count * (this.yellowLight ? 0.2 : 0.38);
      if (this.ready && this.warmPitch !== warm) this.reset();
      this.warm = warm;
    }
    const clear = this.clearDisk;
    let seeds = 0;
    const {left, right, top, bottom} = (this.bounds ??= this.searchBounds(w, h));
    for (let y = top; y <= bottom; y++)
      for (let i = y * w + left; i <= y * w + right; i++) {
        const j = i * 4;
        const r = data[j]!,
          g = data[j + 1]!,
          b = data[j + 2]!;
        const red = r - g,
          gold = r - b;
        if (this.mask[i]) {
          const shifted =
            this.mode === RED
              ? red > -4 && gold > 6 && g - b < red + 30 && red - this.previousRed[i]! > 13
              : red > -22 &&
                gold > 35 &&
                g - b > 24 &&
                r > 105 &&
                gold - this.previousGold[i]! > 15;
          if (shifted && this.ready) {
            motion[i] = 1;
            this.movingPixels++;
          } else if (
            this.ready &&
            this.mode === YELLOW &&
            red > -32 &&
            gold > 35 &&
            g - b > 60 &&
            gold - this.previousGold[i]! > 60
          )
            this.faint.push(i);
          this.previousRed[i] = red;
          this.previousGold[i] = gold;
        }
        // A red print can break into ball-sized islands as players cover
        // it. Learn it only while a clear ball is elsewhere on the pitch.
        // Count raw pigment before compression and colour matching clip it.
        if (
          clear &&
          red > 38 &&
          gold > 42 &&
          g - b < red * 0.85 &&
          ((i % w) - clear.x) ** 2 + (y - clear.y) ** 2 > clear.excludeSquared &&
          this.printed[i]! < 12
        )
          this.printed[i]++;
        let hue = pigment(r, g, b);
        // Wood, cream legs and olive shadows are pale compared with a yellow ball.
        if (hue === YELLOW && !motion[i] && g - b < pale * r) hue = 0;
        // Chroma subsampling blends a fast yellow ball with the green
        // surface. Relax the colour only on newly moving pixels, after
        // establishing the hue. The same disk and outer-ring tests apply.
        if (this.mode === YELLOW && motion[i] && !hue && r >= 129 && red < 40 && g - b > 42)
          hue = YELLOW;
        if (this.warmPitch)
          hue = r > 166 && red > -4 && red < 58 && gold > 40 && g - b > 22 ? YELLOW : 0;
        // In shadow a yellow ball gets dark but keeps its strength of colour, unlike shaded turf.
        if (
          this.mode === YELLOW &&
          !this.warmPitch &&
          r >= 72 &&
          red >= -17 &&
          red < 34 &&
          g - b > 41 &&
          g - b > (expected(i - y * w, y) ? 0.4 : 0.55) * shade * r
        )
          hue = YELLOW;
        // The same yellow ball ranges from pale to deep within one picture. A sample settles the
        // hue but not its strength, only red print has to be told from a red ball that way.
        if (hue && reference) {
          const rg = r - g - (reference.r - reference.g);
          const gb = g - b - (reference.g - reference.b);
          if (hue !== this.explicit || (hue === RED && (Math.abs(rg) > 51 || Math.abs(gb) > 55)))
            hue = 0;
        }
        // A red disk in direct light has a brighter blue channel as well.
        // Require strong separation from both other channels in these pixels.
        const litRed = reference && red >= 55 && gold >= 88 && b <= 120;
        // Saturated red sponsor printing is very common around the centre spot.
        if (
          hue === RED &&
          ((b > (reference?.b ?? 105) + 24 && !litRed) ||
            red > Math.max(108, (reference?.r ?? 0) - (reference?.g ?? 0) + 41))
        )
          hue = 0;
        map[i] = hue;
        if (hue && this.mask[i]) this.candidates[seeds++] = i;
      }
    return seeds;
  }

  /**
   * A calibrated ball lying below a shaft shows a cap of its colour on one or both sides. Look for
   * a disk that only the rod mask and figures interrupt, with nothing of that colour around it. The
   * mask also covers everything beyond the field, so the field has to be visible on opposite sides.
   * Call after `find` came up empty. Evidence for the display of a resting ball, never a measurement.
   */
  split(
    {width: w, height: h, data}: FrameData,
    radiusAt: (x: number, y: number) => number,
  ): Point | null {
    if (this.mode === YELLOW && this.chroma) {
      const speck = this.speck(w, h, data, radiusAt);
      if (speck) return speck;
    }
    const hue = this.explicit;
    if (!hue || this.excluded.has(hue) || this.mode !== hue) return null;
    const map = this.pixels;
    const tried = new Set<number>();
    let best: Point | null = null;
    let bestScore = 0;
    for (let index = 0; index < this.seeds; index++) {
      const seed = this.candidates[index]!;
      // The visible cap touches the rod mask.
      if (this.mask[seed - 1] && this.mask[seed + 1] && this.mask[seed - w] && this.mask[seed + w])
        continue;
      const u = seed % w,
        v = (seed - u) / w;
      const radius = radiusAt(u, v);
      const reach = Math.ceil(radius);
      const margin = reach + Math.ceil(2.6 * radius);
      if (radius < 2.4 || u < margin || v < margin || u >= w - margin || v >= h - margin) continue;
      const ring = (s: number) =>
        directions.map((d) => Math.round(s * d.x * radius) + w * Math.round(s * d.y * radius));
      const [inner, rim, around, field] = [ring(0.4), ring(0.8), ring(1.45), ring(2.5)];
      for (let y = v - reach; y <= v + reach; y++)
        for (let x = u - reach; x <= u + reach; x++) {
          const i = y * w + x;
          if (this.mask[i] || tried.has(i)) continue;
          tried.add(i);
          let edge = 0,
            core = 0,
            open = 0,
            outside = 0,
            across = 0,
            ink = 0;
          for (let k = 0; k < 16; k++) {
            for (const ring of [inner, rim]) {
              const j = i + ring[k]!;
              if (map[j] === hue) {
                if (ring === rim) edge++;
                else core++;
                if (hue === RED && this.isInk(data, 4 * j)) ink++;
              } else if (this.mask[j] && !this.isFigure(data, 4 * j)) open++;
            }
            if (map[i + around[k]!] === hue) outside++;
            if (k < 8 && this.mask[i + field[k]!] && this.mask[i - field[k]!]) across++;
          }
          if (edge < 4 || edge + core < 7 || open > 1 || outside > 1 || across < 3) continue;
          if (4 * ink > edge + core) continue;
          const score = edge + core - 2 * open - 2 * outside;
          if (score > bestScore) {
            bestScore = score;
            best = {x: x + 0.5, y: y + 0.5};
          }
        }
    }
    return best;
  }

  /**
   * A foot or a shaft can leave no more than a few pixels of a yellow ball. They are still far more
   * yellow than wood, skin or painted legs. Accept them next to a rod, and only when no other place
   * on the field shows as much.
   */
  private speck(
    w: number,
    h: number,
    data: Uint8ClampedArray,
    radiusAt: (x: number, y: number) => number,
  ): Point | null {
    const limit = Math.max(56, 0.45 * this.chroma);
    const yellow = (i: number, chroma: number) => {
      const r = data[4 * i]!,
        g = data[4 * i + 1]!,
        b = data[4 * i + 2]!;
      return r > 95 && g - b >= chroma && r - b >= chroma && r - g > -30 && r - g < 45;
    };
    let found: Point | null = null;
    const {left, right, top, bottom} = this.bounds!;
    for (let y = top; y <= bottom; y++)
      for (let i = y * w + left; i <= y * w + right; i++) {
        if (!yellow(i, limit)) continue;
        const x = i - y * w;
        const radius = radiusAt(x, y);
        // The mask hides the rods, but also everything beyond the field.
        if (!this.onField(i, w, radius)) continue;
        if (found) {
          if (Math.hypot(found.x - x, found.y - y) > 2 * radius) return null;
          continue;
        }
        const reach = Math.ceil(2 * radius);
        if (radius < 2.4 || x < reach || y < reach || x >= w - reach || y >= h - reach) return null;
        let n = 0,
          sx = 0,
          sy = 0,
          shaft = 0;
        for (let v = -reach; v <= reach; v++)
          for (let u = -reach; u <= reach; u++) {
            const j = i + v * w + u;
            if (yellow(j, 0.6 * limit)) {
              n++;
              sx += u;
              sy += v;
            } else if (!this.mask[j]) shaft++;
          }
        if (n < 3 || n > 4 * radius * radius || !shaft) return null;
        found = {x: x + sx / n + 0.5, y: y + sy / n + 0.5};
      }
    return found;
  }

  private onField(i: number, w: number, radius: number): boolean {
    let across = 0;
    for (let k = 0; k < 8; k++) {
      const d = directions[k]!;
      const step = Math.round(2.5 * d.x * radius) + w * Math.round(2.5 * d.y * radius);
      if (this.mask[i + step] && this.mask[i - step]) across++;
    }
    return across >= 3;
  }

  private isFigure(data: Uint8ClampedArray, k: number): boolean {
    return this.teams.some(
      (team) => colorDistance(data[k]!, data[k + 1]!, data[k + 2]!, team) < 44,
    );
  }

  /** Dark red print is more saturated than the calibrated ball. A shaded ball loses brightness
   * and saturation together, so a much darker spot of nearly full colour is print as well. */
  private isInk(data: Uint8ClampedArray, k: number): boolean {
    const {r, g} = this.reference!;
    const green = data[k + 1]!;
    const chroma = data[k]! - green;
    return (
      (green < g * 0.76 && chroma > r - g + 15) || (green < g * 0.67 && chroma > (r - g) * 0.85)
    );
  }

  private bestDisk(
    {width: w, height: h, data}: FrameData,
    seeds: number,
    radiusAt: (x: number, y: number) => number,
    predicted: Point | null,
  ) {
    const map = this.pixels;
    const reference = this.reference;
    const yellows: {candidate: BallCandidate; score: number; strength: number}[] = [];
    let best: BallCandidate | undefined;
    let bestHue = 0,
      bestScore = Infinity;
    if (seeds >= 4)
      for (let index = 0; index < seeds; index++) {
        const i = this.candidates[index]!;
        const hue = map[i]!;
        if (this.mode ? this.mode !== hue : this.excluded.has(hue)) continue;
        if (map[i - 1] !== hue && map[i + 1] !== hue) continue;
        if (map[i - w] !== hue && map[i + w] !== hue) continue;
        const x = i % w,
          y = (i - x) / w;
        const radius = radiusAt(x, y);
        const margin = Math.ceil(1.55 * radius);
        if (radius < 1.6 || x < margin || y < margin || x >= w - margin || y >= h - margin)
          continue;
        let dark = 0,
          extended = 0,
          painted = 0,
          ink = 0,
          warmCore = 0,
          inside = 0,
          outside = 0,
          core = 0,
          field = 0,
          outline = 0,
          blue = 0,
          strength = 0;
        let strip = 0,
          rim = 0;
        for (const [k, d] of directions.entries()) {
          const dx = d.x * radius,
            dy = d.y * radius;
          const inner = i + Math.round(0.38 * dx) + w * Math.round(0.38 * dy);
          if (hue === RED && this.printed[inner]! >= 12) painted++;
          if (map[inner] === hue) {
            core++;
            blue += data[4 * inner + 2]!;
            strength += (data[4 * inner + 1]! - data[4 * inner + 2]!) / data[4 * inner]!;
            if (
              this.warmPitch &&
              data[4 * inner]! > 191 &&
              data[4 * inner]! - data[4 * inner + 1]! > 15
            )
              warmCore++;
          }
          const middle = i + Math.round(0.72 * dx) + w * Math.round(0.72 * dy);
          if (map[middle] === hue) inside++;
          const outer = i + Math.round(1.45 * dx) + w * Math.round(1.45 * dy);
          if (map[outer] === hue) {
            outside++;
            rim |= 1 << k;
            if (k >= 8 && rim & (1 << (k - 8))) strip++;
          }
          const o = 4 * outer;
          if (hue === RED && reference)
            for (const at of [inner, middle, outer])
              if (map[at] === hue && this.isInk(data, 4 * at)) ink++;
          if (this.warmPitch) {
            if (data[o]! < 80) dark++;
            if (
              data[o]! > 180 ||
              data[4 * (i + Math.round(1.2 * dx) + w * Math.round(1.2 * dy))]! > 180
            )
              extended++;
          }
          if (data[o + 1]! > data[o]! + 9 && data[o + 1]! > data[o + 2]! + 6) field++;
          if (Math.min(data[o]!, data[o + 1]!, data[o + 2]!) > 185) outline++;
        }
        const near =
          predicted && Math.hypot(x + 0.5 - predicted.x, y + 0.5 - predicted.y) < radius * 2;
        if (this.warmPitch) {
          if (data[4 * i]! < (near ? 175 : 190)) continue;
          // A painted line continues through the outer ring. Where a ball
          // crosses a marking, require a full core or strong colour under
          // the toe and a dark shadow along part of the circumference.
          const disk =
            core + inside >= 25 &&
            (extended <= 1 ||
              (core >= 15 && inside >= 10 && outside <= 3 && dark >= 3 && extended <= 4));
          const golden = (core + inside >= 22 || extended === 0) && warmCore >= 8 && dark >= 2;
          // A partially covered edge must be isolated from bright lines.
          // Reject glare unless the core has a distinct warm tint.
          const tip =
            !extended &&
            dark >= 4 &&
            core + inside >= 10 &&
            (near || (warmCore >= 2 && dark <= 12) || (dark >= 8 && data[4 * i]! <= 205)) &&
            core >= 8 &&
            (warmCore > 0 || data[4 * i]! <= 220);
          if (!disk && !golden && !tip) continue;
        }
        // The wooden rim of a slightly shifted table shows as a narrow strip running through.
        if (hue === YELLOW && strip && !this.warmPitch && inside < 12) continue;
        if (outside > 5 || core < (near ? 5 : 7) || inside < (this.warmPitch ? 0 : near ? 3 : 5))
          continue;
        // Keep tracking a ball rolling over a logo. Never start a new
        // track on old paint without a preceding approach. On a narrow strip of an
        // emblem the blurred edges hide much of the ink. A shaded ball elsewhere
        // shows as much of it, so be this strict only where one is printed.
        const printed = painted >= 7 || ink >= (this.emblem?.[i] ? 3 : 7);
        if (hue === RED && (outline > 7 || (!near && (!field || printed)))) continue;
        // A pink logo often has a pale core and a white border.
        if (
          hue === RED &&
          blue / core > (reference?.b ?? 105) + 22 &&
          (!reference || blue / core > 118 || core + inside < 18)
        )
          continue;
        if (hue === RED && outline >= 3 && field < 4) continue;
        const strong = hue === YELLOW && !this.warmPitch && strength > STRONG * core;
        const cost =
          (32 -
            core -
            inside +
            outside * 3 +
            (this.warmPitch ? 0 : (strong ? 0 : Math.max(0, 6 - field) * 0.8) + outline * 0.7)) /
          34;
        const candidate = {
          x: x + 0.5,
          y: y + 0.5,
          area: Math.PI * radius ** 2,
          sizeCost: cost,
          strong: cost < 0.72,
        };
        const score = cost - (near ? 0.16 : 0);
        if (hue === YELLOW && !this.warmPitch) {
          yellows.push({candidate, score, strength: strength / core});
          continue;
        }
        if (score >= bestScore) continue;
        bestScore = score;
        bestHue = hue;
        best = candidate;
      }
    // Of several yellow spots the ball is the strongest. Shading makes one side of it stronger,
    // so the shape alone decides on the exact place.
    let top = yellows[0];
    for (const spot of yellows)
      if (spot.score - spot.strength < top!.score - top!.strength) top = spot;
    for (const {candidate, score} of yellows) {
      const apart = Math.hypot(candidate.x - top!.candidate.x, candidate.y - top!.candidate.y);
      if (score >= bestScore || apart > 3 * radiusAt(candidate.x, candidate.y)) continue;
      bestScore = score;
      bestHue = YELLOW;
      best = candidate;
    }
    return {best, bestHue};
  }
}
