import type {Calibration} from '../vision/calibration';
import {sampleColor, type FrameData, type Rgb} from '../vision/color';
import {TableProjection} from '../vision/frame-analyzer';
import type {TableProfile} from '../vision/table';

export type TableStyle = 'leonhart' | 'ullrich' | 'garlando' | 'tornado' | 'bonzini';

export const DEFAULT_TABLE_STYLE = 'leonhart';

export interface TableAppearance {
  style: TableStyle;
  wood: string;
  surface: string;
  trim: string;
}

export const TABLE_NAMES: Record<TableStyle, string> = {
  leonhart: 'Leonhart',
  ullrich: 'Ullrich',
  garlando: 'Garlando',
  tornado: 'Tornado',
  bonzini: 'Bonzini',
};

export const TABLE_ACCENTS: Record<TableStyle, string> = {
  leonhart: '#59A840',
  ullrich: '#eda83c',
  garlando: '#184d91',
  tornado: '#ecb54a',
  bonzini: '#c9d0d4',
};

/** Visual interpretations. All dimensions and field markings still come from the calibrated profile. */
export const TABLE_STYLES: Record<TableStyle, TableAppearance> = {
  leonhart: {style: 'leonhart', wood: '#59A840', surface: '#577463', trim: '#333536'},
  ullrich: {style: 'ullrich', wood: '#273f5b', surface: '#287569', trim: '#c4ccd0'},
  garlando: {style: 'garlando', wood: '#e6e5dc', surface: '#70a271', trim: '#c0c6ce'},
  tornado: {style: 'tornado', wood: '#53565d', surface: '#45a869', trim: '#252327'},
  bonzini: {style: 'bonzini', wood: '#d9b27c', surface: '#4c9373', trim: '#d8412d'},
};

/** The two tournament counters use contrasting groups of five. */
export function beadFinish(style: TableStyle, index: number) {
  if (style === 'tornado') return index < 5 ? 'dark' : 'accent';
  const white = style === 'garlando' ? index >= 5 : index % 5 === 4;
  return white ? 'liner' : 'team';
}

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
  // A calibration that is a few pixels off misses the centre of a narrow rail. Search across it.
  const rails = (match: (color: Rgb) => boolean) =>
    [-1, 1].every((side) =>
      [0, 0.5, 1, 1.5, 2].some((offset) => {
        const outside = offset * wallThickness;
        return count(side < 0 ? -outside : W + outside, wallHeight, match) >= 8;
      }),
    );
  const dark = ({r, g, b}: Rgb) =>
    Math.max(r, g, b) < 70 && Math.max(r, g, b) - Math.min(r, g, b) < 30;
  // Overhead lights can make one charcoal rail considerably brighter than the figures.
  const charcoal = ({r, g, b}: Rgb) =>
    Math.max(r, g, b) < 120 && Math.max(r, g, b) - Math.min(r, g, b) < 30;
  const lime = ({r, g, b}: Rgb) => g >= 110 && r > b + 15 && g > r + 6 && g > b + 45;
  const gold = ({r, g, b}: Rgb) => r >= 140 && r > g + 15 && g > b + 45;
  const red = ({r, g, b}: Rgb) => r >= 95 && r > g + 40 && r > b + 40;
  const blue = ({r, g, b}: Rgb) => b >= 90 && b > r + 40 && b > g + 25;
  const silver = ({r, g, b}: Rgb) =>
    Math.min(r, g, b) > 140 && Math.max(r, g, b) - Math.min(r, g, b) < 36;
  const teams = [homeColor, awayColor];
  if (teams.some(dark) && rails(charcoal)) {
    if (teams.some(lime)) return 'leonhart';
    if (teams.some(gold)) return 'tornado';
  }
  // White shorts wash out the blue of the other team, so red shirts and rails have to do.
  if (teams.some(red) && rails(red)) return 'bonzini';
  if (rails(silver)) return teams.some(blue) && teams.some(red) ? 'garlando' : 'ullrich';
  return null;
}
