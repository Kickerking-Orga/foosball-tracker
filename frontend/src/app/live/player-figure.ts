import {BufferGeometry, Float32BufferAttribute} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {FigureShape} from '../vision/table';
import {DEFAULT_TABLE_STYLE, type TableStyle} from './table-styles';

/** Cross-section: height above the rod axis, width across the table, depth along it (mm). */
type Ring = readonly [z: number, width: number, depth: number];

/** `team` takes the colour of the side, `liner` is off-white and `dark` nearly black. */
interface Section {
  finish: 'team' | 'liner' | 'dark';
  rings: Ring[];
  /** 1 is an ellipse, smaller values approach a rectangle. */
  roundness: number;
}

const ellipsoid = (center: number, width: number, depth: number, height: number): Ring[] =>
  Array.from({length: 11}, (_, i) => {
    const angle = Math.PI * (i / 10 - 0.5);
    const r = Math.max(0.02, Math.cos(angle));
    return [center + (Math.sin(angle) * height) / 2, width * r, depth * r];
  });

/**
 * The moulded figures of each make, from the toe to the crown. Proportions were read from product
 * photos, lengths come from the profile. Depths of the Garlando and Bonzini bodies are estimates.
 */
const FORMS: Record<TableStyle, (shape: FigureShape) => Section[]> = {
  /** Soccer figure: round head with a cap, block shoulders, three belts, straight legs. */
  leonhart: ({headAbovePivot: head, pivotToFoot: h, chestWidth: w, footWidth: f, footDepth: d}) => [
    {
      finish: 'team',
      roundness: 0.55,
      rings: [
        ...boot(h, f, d, 0.75),
        [-h * 0.74, f * 0.86, 13],
        [-h * 0.55, f * 0.93, 14],
        ...[-0.52, -0.455, -0.39].flatMap((z, i): Ring[] => [
          [h * z - 1.6, w * 0.7, 15 + 1.5 * i],
          [h * z - 1, w * 0.79, 18 + 1.5 * i],
          [h * z + 1, w * 0.79, 18 + 1.5 * i],
          [h * z + 1.6, w * 0.71, 16 + 1.5 * i],
        ]),
        [-h * 0.21, w * 0.77, 23],
        [-h * 0.19, w, 26],
        [0, w, 28],
        [head * 0.21, w, 26],
        [head * 0.25, w * 0.8, 20],
        [head * 0.34, w * 0.42, 14],
      ],
    },
    {finish: 'team', roundness: 1, rings: ellipsoid(head * 0.655, 29, 29, head * 0.69)},
  ],
  /** Angular head with flat hair on a thin neck, a slim waist and shorts. */
  ullrich: ({headAbovePivot: head, pivotToFoot: h, chestWidth: w, footWidth: f, footDepth: d}) => [
    {
      finish: 'team',
      roundness: 0.42,
      rings: [
        ...boot(h, f, d, 0.74),
        [-h * 0.73, f * 0.86, 12],
        [-h * 0.54, f * 0.86, 12.5],
        [-h * 0.53, w * 0.68, 15],
        [-h * 0.34, w * 0.7, 18],
        [-h * 0.33, w * 0.64, 16.5],
        [-h * 0.17, w * 0.79, 22],
        [-h * 0.15, w, 26],
        [0, w, 28],
        [head * 0.2, w, 25],
        [head * 0.28, w * 0.86, 20],
        [head * 0.34, w * 0.38, 12],
        [head * 0.42, w * 0.36, 12],
        [head * 0.46, w * 0.52, 19],
        [head * 0.62, w * 0.6, 23],
        [head * 0.86, w * 0.66, 25],
        [head * 0.98, w * 0.64, 23],
        [head, w * 0.56, 19],
      ],
    },
  ],
  /** Smooth body without belts: sloping shoulders, small bare head, legs tapering to the ankle. */
  garlando: ({headAbovePivot: head, pivotToFoot: h, chestWidth: w, footWidth: f, footDepth: d}) => [
    {
      finish: 'team',
      roundness: 0.75,
      rings: [
        ...boot(h, f, d, 0.81),
        [-h * 0.79, f * 0.82, 12],
        [-h * 0.6, w * 0.6, 14],
        [-h * 0.4, w * 0.74, 17],
        [-h * 0.23, w * 0.82, 20],
        [-h * 0.2, w * 0.92, 23],
        [-h * 0.06, w, 24],
        [head * 0.1, w, 24],
        [head * 0.3, w * 0.76, 20],
        [head * 0.42, w * 0.4, 13],
        [head * 0.52, w * 0.28, 11],
      ],
    },
    {finish: 'team', roundness: 1, rings: ellipsoid(head * 0.73, 18, 19, head * 0.54)},
  ],
  /** Wide brim, washers moulded onto the shoulders, a plain stem and a wedge-shaped boot. */
  tornado: ({headAbovePivot: head, pivotToFoot: h, chestWidth: w, footWidth: f, footDepth: d}) => [
    {
      finish: 'team',
      roundness: 0.36,
      rings: [
        [-h, f * 0.9, d * 0.15],
        [-h + 1.5, f, d * 0.27],
        [-h * 0.93, f, d * 0.43],
        [-h * 0.85, f, d * 0.69],
        [-h * 0.76, f, d * 0.84],
        [-h * 0.68, f, d * 0.94],
        [-h * 0.6, f, d],
        [-h * 0.54, f, d * 0.86],
        [-h * 0.52, f * 0.8, 16.5],
        [-h * 0.27, f * 0.94, 19.5],
        [-h * 0.2, w * 0.74, 23],
        [head * 0.3, w * 0.74, 24],
        [head * 0.5, w * 0.7, 22],
      ],
    },
    {
      finish: 'team',
      roundness: 1,
      rings: [
        [head * 0.36, 20, 20],
        [head * 0.62, 24, 24],
        [head * 0.64, 28, 28],
        [head * 0.69, 28, 28],
        [head * 0.84, 24.5, 24.5],
        [head * 0.95, 16, 16],
        [head, 7, 7],
      ],
    },
  ],
  /** Painted aluminium footballer: dark hair and boots, light shorts and legs, coloured shirt. */
  bonzini: ({headAbovePivot: head, pivotToFoot: h, chestWidth: w, footWidth: f, footDepth: d}) => [
    {finish: 'dark', roundness: 0.5, rings: boot(h, f, d, 0.8)},
    {
      finish: 'team',
      roundness: 0.7,
      rings: [
        [-h * 0.81, f * 0.88, 13],
        [-h * 0.62, f * 1.05, 15],
        [-h * 0.57, f * 1.08, 15.5],
      ],
    },
    {
      finish: 'liner',
      roundness: 0.7,
      rings: [
        [-h * 0.58, f, 14],
        [-h * 0.45, f * 1.04, 16],
        [-h * 0.44, w * 0.7, 20],
        [-h * 0.18, w * 0.82, 22],
      ],
    },
    {
      finish: 'team',
      roundness: 0.7,
      rings: [
        [-h * 0.19, w * 0.88, 23],
        [-h * 0.08, w * 0.95, 26],
        [head * 0.1, w, 27],
        [head * 0.32, w * 0.97, 25],
        [head * 0.41, w * 0.7, 19],
      ],
    },
    {
      finish: 'liner',
      roundness: 1,
      rings: [[head * 0.36, 15, 15], ...ellipsoid(head * 0.72, 16.5, 17.5, head * 0.54).slice(2)],
    },
    // Hair covers the crown and stays clear of the face below the hairline.
    {
      finish: 'dark',
      roundness: 1,
      rings: [
        [head * 0.8, 17, 18],
        [head * 0.86, 17, 18],
        [head * 0.95, 13, 14],
        [head, 6, 6.5],
      ],
    },
  ],
};

/** Depth of the body where the rod passes through, front to back (mm). */
export const CHEST_DEPTH: Record<TableStyle, number> = {
  leonhart: 28,
  ullrich: 28,
  garlando: 24,
  tornado: 24,
  bonzini: 26.5,
};

/**
 * The rounded toe up to the ankle, `top` as a share of the length below the rod. The sole keeps
 * the depth of the contact model, so a held ball touches the foot.
 */
function boot(h: number, width: number, depth: number, top: number): Ring[] {
  return [
    [-h, width * 0.87, depth * 0.87],
    [-h + 1.5, width, depth],
    [-h * 0.9, width, depth * 0.98],
    [-h * top, width * 0.97, depth * 0.66],
  ];
}

const SIDES = 16;

function loft({rings, roundness}: Section): BufferGeometry {
  const points: number[] = [],
    indices: number[] = [],
    uv: number[] = [];
  const round = (n: number) => Math.sign(n) * Math.abs(n) ** roundness;
  rings.forEach(([z, width, depth], j) => {
    for (let i = 0; i < SIDES; i++) {
      const a = (i * 2 * Math.PI) / SIDES;
      points.push((round(Math.cos(a)) * depth) / 2, (round(Math.sin(a)) * width) / 2, z);
      uv.push(i / SIDES, j / rings.length);
      const n = j * SIDES + i,
        next = j * SIDES + ((i + 1) % SIDES);
      if (j) indices.push(n - SIDES, next - SIDES, n, next - SIDES, next, n);
    }
  });
  const end = (rings.length - 1) * SIDES;
  for (let i = 1; i < SIDES - 1; i++) indices.push(0, i + 1, i, end, end + i, end + i + 1);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(points, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export function playerParts(shape: FigureShape, style: TableStyle = DEFAULT_TABLE_STYLE) {
  return FORMS[style](shape).map((section) => ({finish: section.finish, geometry: loft(section)}));
}

/** The whole figure as one shell, from toe to crown. */
export function playerBody(shape: FigureShape, style?: TableStyle): BufferGeometry {
  return mergeGeometries(playerParts(shape, style).map(({geometry}) => geometry));
}
