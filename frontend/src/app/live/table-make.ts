import { luminance, sampleColor, type FrameData } from '../vision/color';
import { applyHomography, computeHomography, type Point } from '../vision/geometry';
import type { TableStyle } from './table-styles';

/** The table is straightened to this many cells, with a margin that shows rails and cabinet. */
const LENGTH = 56;
const WIDTH = 34;
const MARGIN_X = 9;
const MARGIN_Y = 6;

type Colour = [y: number, cb: number, cr: number];

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
const at = (ordered: number[], share: number) => ordered[Math.round(share * (ordered.length - 1))]!;
const median = (patch: Colour[]) =>
  [0, 1, 2].map((c) => at(sorted(patch.map((p) => p[c]!)), 0.5)) as Colour;

/**
 * Colours of fixed places on the straightened table: rails, walls, both ends, corners, field and
 * centre, and how strongly the field colours vary. Which end or side is which does not matter.
 */
function tableColours(frame: FrameData, corners: readonly Point[]): number[] | null {
  if (corners.length !== 4) return null;
  const { width, height } = frame;
  let toImage;
  try {
    toImage = computeHomography(
      [
        { x: 0, y: 0 },
        { x: LENGTH, y: 0 },
        { x: LENGTH, y: WIDTH },
        { x: 0, y: WIDTH },
      ],
      corners.map((p) => ({ x: p.x * width, y: p.y * height })),
    );
  } catch {
    return null;
  }
  const patch = (x0: number, x1: number, y0: number, y1: number): Colour[] => {
    const colours: Colour[] = [];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const p = applyHomography(toImage, { x: x + 0.5, y: y + 0.5 });
        const { r, g, b } = sampleColor(
          frame,
          Math.max(1, Math.min(width - 2, p.x)),
          Math.max(1, Math.min(height - 2, p.y)),
          1,
        )!;
        const l = luminance(r, g, b);
        colours.push([l, b - l, r - l]);
      }
    return colours;
  };
  const [L, W, X, Y] = [LENGTH, WIDTH, MARGIN_X, MARGIN_Y];
  const places = [
    [patch(0, L, 1 - Y, 4 - Y), patch(0, L, W + Y - 4, W + Y - 1)], // rails
    [patch(0, L, -2, 0), patch(0, L, W, W + 2)], // walls
    [patch(2 - X, 6 - X, 0, W), patch(L + X - 6, L + X - 2, 0, W)], // ends
    [
      patch(1, 5, 1, 4),
      patch(L - 5, L - 1, 1, 4),
      patch(1, 5, W - 4, W - 1),
      patch(L - 5, L - 1, W - 4, W - 1),
    ],
    [patch(6, L - 6, 4, W - 4)],
    [patch(L / 2 - 3, L / 2 + 3, W / 2 - 3, W / 2 + 3)],
  ].map((patches) => patches.map(median));
  const values = places.flatMap((colours) => {
    const light = sorted(colours.map((c) => c[0]));
    return [
      ...[0, 1, 2].map(
        (c) => colours.reduce((sum, colour) => sum + colour[c]!, 0) / colours.length,
      ),
      light[0]!,
      light.at(-1)!,
    ];
  });
  const field = patch(0, L, 0, W);
  const middle = median(field);
  const [light, blue, red] = [0, 1, 2].map((c) => sorted(field.map((p) => p[c]! - middle[c]!)));
  const share = (match: (p: Colour) => boolean) => field.filter(match).length / field.length;
  return [
    ...values,
    ...[0.02, 0.98].flatMap((s) => [at(blue!, s), at(red!, s)]),
    ...[0.02, 0.1, 0.9, 0.98].map((s) => at(light!, s)),
    share((p) => Math.hypot(p[1] - middle[1], p[2] - middle[2]) > 30),
    share((p) => p[0] - middle[0] < -40),
    share((p) => p[0] - middle[0] > 50),
  ];
}

/**
 * One row per answer: bias, then one weight per value of `tableColours`. Learned from 38 videos, see
 * docs/tischmodell.md. The last answer stands for other makes, among them Ullrich.
 */
const ANSWERS: readonly (TableStyle | null)[] = [
  'bonzini',
  'garlando',
  'leonhart',
  'tornado',
  null,
];
const WEIGHTS: readonly (readonly number[])[] = [
  // bonzini
  [
    -1.52, 0.00517, -0.00513, 0.0174, 0.00726, 0.00326, 0.000122, -0.0245, 0.0251, -0.000268,
    0.000576, 0.0031, -0.0203, 0.0296, 0.00336, 0.000509, 0.00142, -0.00396, 0.00399, 0.000266,
    0.00232, -0.000153, 0.011, -0.005, -0.000153, -0.000153, -0.00204, 0.0148, -0.0109, -0.00204,
    -0.00204, -0.00453, -0.00619, -0.00425, 0.00598, 0.0054, 0.00615, -0.00919, -0.00112, 0.834,
    -2.22, -1.99,
  ],
  // garlando
  [
    -8.25, 0.00155, 0.0014, -0.00403, 0.00171, 0.00125, 0.00741, -0.000602, -0.0032, 0.00748,
    0.00689, -0.00676, 0.0045, -0.0122, -0.00358, -0.00408, 0.00497, -0.00676, 0.00929, 0.00255,
    0.00387, 0.00203, -0.00442, -0.00386, 0.00203, 0.00203, 0.00181, -0.0144, -0.00792, 0.00181,
    0.00181, 0.00649, -0.0127, 0.00854, 0.0063, -0.00272, -0.00544, 0.0159, 0.00243, 0.112, 1.97,
    6.14,
  ],
  // leonhart
  [
    7.23, -0.00362, 0.0195, -0.00426, -0.00479, -0.00245, -0.00168, 0.0156, -0.00906, -0.00386,
    0.00101, -0.000645, 0.028, -0.0331, 0.00416, -0.00395, -0.0033, 0.0156, 0.0154, -0.00143,
    -0.00244, 0.00239, 0.00662, 0.0142, 0.00239, 0.00239, 0.00383, -0.00211, -0.0107, 0.00383,
    0.00383, -0.00333, 0.0199, -0.00343, -0.0181, 0.00464, 0.0246, -0.00507, -0.0139, -2.25, -5.29,
    -3.23,
  ],
  // tornado
  [
    -4.37, -0.00351, -0.00698, -0.00004, -0.00315, -0.00324, -0.00254, 0.00363, -0.00886, -0.00206,
    -0.00295, 0.00276, -0.00323, 0.00349, -0.00541, 0.0071, -0.00324, -0.0186, -0.0226, -0.00208,
    -0.00282, 0.00288, -0.0191, -0.0163, 0.00288, 0.00288, 0.00565, 0.000209, 0.0144, 0.00565,
    0.00565, -0.019, -0.0349, -0.000611, 0.00545, -0.00554, 0.00302, -0.00154, 0.00191, 1.66, -1.72,
    -0.649,
  ],
  // other
  [
    6.91, 0.000415, -0.00878, -0.0091, -0.00102, 0.00118, -0.00332, 0.00587, -0.00395, -0.00128,
    -0.00553, 0.00154, -0.00903, 0.0121, 0.00146, 0.000418, 0.000147, 0.0137, -0.00608, 0.000701,
    -0.000939, -0.00714, 0.00591, 0.0109, -0.00714, -0.00714, -0.00925, 0.00156, 0.0151, -0.00925,
    -0.00925, 0.0203, 0.0339, -0.00026, 0.000407, -0.00179, -0.0284, -0.000067, 0.0107, -0.352,
    7.26, -0.269,
  ],
];

/** Titles, cuts and arms spoil single pictures, so several of them decide together. */
const MIN_PICTURES = 8;
/** Below this mean probability the make stays open. */
const MIN_SHARE = 0.5;

/** How likely each answer is for one picture of a calibrated table. */
export function rateMake(frame: FrameData, corners: readonly Point[]): number[] | null {
  const colours = tableColours(frame, corners);
  if (!colours) return null;
  const scores = WEIGHTS.map(([bias, ...weights]) =>
    weights.reduce((sum, weight, i) => sum + weight * colours[i]!, bias!),
  );
  const best = Math.max(...scores);
  const shares = scores.map((score) => Math.exp(score - best));
  const total = shares.reduce((a, b) => a + b);
  return shares.map((share) => share / total);
}

/** The make all pictures agree on, or null while it is open or none of the known ones. */
export function suggestMake(ratings: readonly number[][]): TableStyle | null {
  if (ratings.length < MIN_PICTURES) return null;
  const mean = ANSWERS.map((_, i) => ratings.reduce((sum, r) => sum + r[i]!, 0) / ratings.length);
  const share = Math.max(...mean);
  return share >= MIN_SHARE ? ANSWERS[mean.indexOf(share)]! : null;
}
