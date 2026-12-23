import type { Point } from './geometry';

/** Makes the vision model can tell apart. "other" also covers a table it does not recognise. */
export const TABLE_BRANDS = [
  'leonhart',
  'tornado',
  'garlando',
  'ullrich',
  'bonzini',
  'other',
] as const;
export type TableBrand = (typeof TABLE_BRANDS)[number];

export const BRAND_NAMES: Record<TableBrand, string | null> = {
  leonhart: 'Leonhart',
  tornado: 'Tornado',
  garlando: 'Garlando',
  ullrich: 'Ullrich',
  bonzini: 'Bonzini',
  other: null,
};

/**
 * The table style with the dimensions for this make. There are none for Bonzini yet, so it uses the
 * default table. Null if the model did not recognise the table.
 */
export function styleOf(brand: TableBrand) {
  if (brand === 'other') return null;
  return brand === 'bonzini' ? 'leonhart' : brand;
}

/** Seen in the picture, in the order top left, top right, bottom right, bottom left. */
type Quad = [Point, Point, Point, Point];

/** What a vision model read from one picture. Points are normalised to the picture (0..1). */
export interface TableReading {
  brand: TableBrand;
  /** Where the playing field meets the walls. Null if a corner lies outside the picture. */
  field: Quad | null;
  /** Where the two goalie rods enter the side walls. */
  rodEnds: Quad | null;
  /** The goals are at the left and right side of the picture, not at its top and bottom. */
  sideways: boolean;
  /** On the chest of one figure per team, first the team of the goalie at the top (or left). */
  figures: [Point, Point] | null;
  ball: Point | null;
}

/**
 * The picture is sent in the top left of a black square with this edge length. Some models answer
 * in pixels and others in thousandths of the picture; here both are the same.
 */
export const READING_SIZE = 1000;

const CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const;

export const TABLE_PROMPT = `The picture shows a foosball table (table football), usually filmed from above or at an angle. Measure it for a camera calibration.

The picture is 1000 x 1000 pixels. A black area at the bottom or right is only padding. All coordinates are [x, y] in pixels from the top left. Look closely, an error of 5 pixels is already visible.

brand - the make of the table, one of:
- "leonhart": black cabinet, coloured goal frames (often lime green or blue) with a clear plastic cover, one goalie figure, white inner walls
- "tornado": black or dark cabinet, three goalie figures on each goalie rod, a red and black "T" logo in the middle of a bright green field, bead counters
- "garlando": white or silver cabinet, one goalie figure, the green field has cut-off white corners, usually red against blue figures
- "ullrich": black or blue cabinet with "ullrich-sport" lettering, one goalie figure, dark figures without coloured goal frames
- "bonzini": light wood cabinet, often with rounded red side rails, painted metal figures with shirts, white trousers and legs apart, no field lines
- "other": none of these, or not clear
Lettering on the table wins over everything else. Ignore names in overlays, banners and on clothing.

sideways - true if the two goals are at the left and right side of the picture, false if they are at its top and bottom.

field - the four corners of the visible playing surface: where its floor meets the foot of the inner walls. Not the outer cabinet, not the top of the walls and not the printed lines. White or cut-off corners of the floor belong to the field.

rodEnds - look at the two goalie rods, the first and the last rod of the table right in front of the goals. For both ends of each give the point where the rod enters the inner side wall. Not the handles and not the rod ends outside the cabinet.

"topLeft", "topRight", "bottomRight" and "bottomLeft" always mean the position in the picture. Use null for a point outside the picture; do not guess it.

figures - for each team one point on the chest of an upright, clearly visible figure where its shirt colour shows. "first" is the team whose goalie stands at the top goal (at the left goal if sideways), "second" the other team.

ball - the centre of the ball on the field, or null if you cannot see it. Not the figures' heads, not the bead counters.`;

const point = {
  anyOf: [
    { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 },
    { type: 'null' },
  ],
};
const quad = {
  type: 'object',
  properties: Object.fromEntries(CORNERS.map((name) => [name, point])),
  required: CORNERS,
  additionalProperties: false,
};

/** JSON schema of the answer, for providers with structured output. */
export const TABLE_SCHEMA = {
  type: 'object',
  properties: {
    brand: { type: 'string', enum: TABLE_BRANDS },
    sideways: { type: 'boolean' },
    field: quad,
    rodEnds: quad,
    figures: {
      type: 'object',
      properties: { first: point, second: point },
      required: ['first', 'second'],
      additionalProperties: false,
    },
    ball: point,
  },
  required: ['brand', 'sideways', 'field', 'rodEnds', 'figures', 'ball'],
  additionalProperties: false,
};

/**
 * Checks the answer of the model. Anything unusable becomes null instead of a wrong measurement.
 * `aspect` is width / height of the picture inside the square.
 */
export function readTableAnswer(text: string, aspect: number): TableReading | null {
  let answer: Record<string, unknown>;
  try {
    // Some models wrap the JSON in a code block or a sentence.
    answer = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
  const width = READING_SIZE * Math.min(1, aspect);
  const height = READING_SIZE * Math.min(1, 1 / aspect);
  const point = (value: unknown): Point | null => {
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [x, y] = [Number(value[0]) / width, Number(value[1]) / height];
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  };
  const points = (value: unknown, names: readonly string[]) => {
    const found = names.map((name) => point((value as Record<string, unknown> | null)?.[name]));
    return found.every((p) => p !== null) ? found : null;
  };
  const { brand, field, rodEnds, sideways, figures, ball } = answer;
  return {
    brand: TABLE_BRANDS.find((name) => name === brand) ?? 'other',
    field: points(field, CORNERS) as Quad | null,
    rodEnds: points(rodEnds, CORNERS) as Quad | null,
    sideways: sideways === true,
    figures: points(figures, ['first', 'second']) as [Point, Point] | null,
    ball: point(ball),
  };
}
