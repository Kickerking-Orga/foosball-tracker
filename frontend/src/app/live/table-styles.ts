import type {Calibration} from '../vision/calibration';
import {sampleColor, type FrameData, type Rgb} from '../vision/color';
import {TableProjection} from '../vision/frame-analyzer';
import type {TableProfile} from '../vision/table';

export type TableStyle = 'classic' | 'leonhart' | 'ullrich';

export interface TableAppearance {
  style: TableStyle;
  wood: string;
  surface: string;
  trim: string;
}

export const TABLE_ACCENTS: Record<TableStyle, string> = {
  classic: '#89929d',
  leonhart: '#a3cf42',
  ullrich: '#eda83c',
};

/** Visual interpretations. All dimensions and field markings still come from the calibrated profile. */
export const TABLE_STYLES: Record<TableStyle, TableAppearance> = {
  classic: {style: 'classic', wood: '#935637', surface: '#397663', trim: '#222a32'},
  leonhart: {style: 'leonhart', wood: '#293532', surface: '#577463', trim: '#181c20'},
  ullrich: {style: 'ullrich', wood: '#273f5b', surface: '#287569', trim: '#c4ccd0'},
};

/**
 * Match a palette, never assume a manufacturer. Sample both top rails at cabinet height,
 * independently of camera orientation. Unknown, cropped or inconsistent views get no hint.
 */
export function suggestTableStyle(
  frame: FrameData,
  calibration: Calibration,
  profile: TableProfile,
): TableStyle | null {
  const {homeColor, awayColor, corners, rodEnds} = calibration;
  if (corners.length !== 4 || rodEnds?.length !== 4 || !homeColor || !awayColor) return null;
  const {width, height} = frame;
  let projection: TableProjection;
  try {
    projection = new TableProjection(profile, calibration, width, height);
  } catch {
    // A user may still be adjusting a degenerate set of calibration points.
    return null;
  }
  const {
    length: L,
    width: W,
    cabinet: {wallHeight, wallThickness},
  } = profile;
  const count = (y: number, z: number, match: (color: Rgb) => boolean) => {
    let hits = 0;
    for (let i = 0; i < 12; i++) {
      const p = projection.toImageAtHeight({x: (L * (i + 0.5)) / 12, y}, z);
      if (!(p.x >= 1 && p.x < width - 1 && p.y >= 1 && p.y < height - 1)) continue;
      const color = sampleColor(frame, p.x, p.y, 1);
      if (color && match(color)) hits++;
    }
    return hits;
  };
  const green = ({r, g, b}: Rgb) => g > 55 && g > r + 5 && g > b + 6;
  const field = [0.16, 0.36, 0.64, 0.84].reduce((sum, y) => sum + count(W * y, 0, green), 0);
  if (field < 26) return null;
  const rails = (match: (color: Rgb) => boolean) =>
    [-wallThickness / 2, W + wallThickness / 2].every((y) => count(y, wallHeight, match) >= 8);
  const dark = ({r, g, b}: Rgb) =>
    Math.max(r, g, b) < 70 && Math.max(r, g, b) - Math.min(r, g, b) < 30;
  const lime = ({r, g, b}: Rgb) => g >= 110 && r > b + 23 && g > r + 6 && g > b + 45;
  const silver = ({r, g, b}: Rgb) =>
    Math.min(r, g, b) > 140 && Math.max(r, g, b) - Math.min(r, g, b) < 36;
  if ([homeColor, awayColor].some(dark) && [homeColor, awayColor].some(lime) && rails(dark))
    return 'leonhart';
  if (rails(silver)) return 'ullrich';
  return null;
}
