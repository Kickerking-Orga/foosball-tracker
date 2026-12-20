export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function warmTint(r: number, g: number, b: number): boolean {
  return Math.abs(r - g) < 15 && g - b > 36;
}

/** When the pitch and its white markings both look yellow, a single
 * bright pixel can imitate a rebound. Average the source neighbourhood
 * on resize in both the live path and the video scanner. */
export function analysisImageQuality(surface?: Rgb): 'medium' | 'low' {
  return surface && warmTint(surface.r, surface.g, surface.b) ? 'medium' : 'low';
}

/** Minimal frame representation so the vision code runs without DOM types (and in tests). */
export interface FrameData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Distance in YCbCr space with brightness down-weighted, so shading on the
 * table changes the result much less than an actual change of hue.
 */
export function colorDistance(r: number, g: number, b: number, ref: Rgb): number {
  const dy = luminance(r, g, b) - luminance(ref.r, ref.g, ref.b);
  const dcb = -0.168736 * (r - ref.r) - 0.331264 * (g - ref.g) + 0.5 * (b - ref.b);
  const dcr = 0.5 * (r - ref.r) - 0.418688 * (g - ref.g) - 0.081312 * (b - ref.b);
  return Math.sqrt(0.35 * 0.35 * dy * dy + dcb * dcb + dcr * dcr);
}

export function isWhitish(
  r: number,
  g: number,
  b: number,
  minBrightness: number,
  maxSpread: number,
): boolean {
  const min = Math.min(r, g, b);
  const max = Math.max(r, g, b);
  return min >= minBrightness && max - min <= maxSpread;
}

/** Average colour of a square patch around (x, y) in frame pixels. */
export function sampleColor(frame: FrameData, x: number, y: number, radius = 2): Rgb | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const cx = Math.round(x);
  const cy = Math.round(y);
  for (let yy = cy - radius; yy <= cy + radius; yy++) {
    if (yy < 0 || yy >= frame.height) {
      continue;
    }
    for (let xx = cx - radius; xx <= cx + radius; xx++) {
      if (xx < 0 || xx >= frame.width) {
        continue;
      }
      const i = (yy * frame.width + xx) * 4;
      r += frame.data[i]!;
      g += frame.data[i + 1]!;
      b += frame.data[i + 2]!;
      n++;
    }
  }
  return n === 0 ? null : {r: r / n, g: g / n, b: b / n};
}

export function toCss({r, g, b}: Rgb): string {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}
