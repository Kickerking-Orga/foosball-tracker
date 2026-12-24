import type {Detail} from './detail';
import type {TableProjection} from './frame-analyzer';
import {applyHomography, computeHomography, type Point} from './geometry';
import type {CounterShape, TableProfile, Team} from './table';

/** Where the counter is in this camera, compared to its usual place. */
interface Place {
  dx: number;
  dy: number;
  scale: number;
}

/** Colours of a part of the cabinet, one sample per millimetre. */
interface Strip {
  rows: number;
  data: Float32Array;
}

export interface Reading extends Place {
  /** Beads at the right stop. */
  count: number;
  /** Share of the colour variation that this number leaves unexplained. */
  rest: number;
  /** How many times more the next best number leaves unexplained. */
  margin: number;
}

/** What a counter shows after a change. */
export interface CounterEvent {
  team: Team;
  goals: number;
  /** All beads were pushed back to one side: a new set begins. */
  reset: boolean;
}

/** Seconds between two readings. Beads are moved by hand, so that is often enough. */
export const COUNTER_INTERVAL = 1;
/** Rows of the strip across the bar, colours and the number of a bare part of the bar. */
const [ROWS, CHANNELS, LEFT_STOP, RIGHT_STOP, BARE] = [6, 3, 7, 8, 9];
/** Visible part of the two stops at least (mm). */
const STOP = 8;
type Window = Record<keyof Place, number[]>;
/** Steps around the usual place while the counter is searched, and around the place found. */
const WIDE: Window = {
  dx: range(-16, 16, 4),
  dy: range(-20, 20, 4),
  scale: [0.92, 0.96, 1, 1.04, 1.08, 1.12],
};
const NEAR: Window = {
  dx: range(-4, 4, 2),
  dy: range(-4, 4, 2),
  scale: [-0.02, -0.01, 0, 0.01, 0.02],
};
/** The place follows a camera that moves a little, by this share of the difference per reading. */
const FOLLOW = 0.2;
/** But never further than this from where the counter was found. */
const LEASH: Place = {dx: 6, dy: 6, scale: 0.02};
/** Readings that must agree on the place of the counter, out of the last ones. */
const [AGREE, SEARCHES] = [3, 8];
/** A hand in front of the counter or a bead halfway leaves more unexplained than this. */
const [MAX_REST, MIN_MARGIN] = [0.3, 1.4];
/** A larger one says no more about the place of the counter. */
const MAX_MARGIN = 3;
/** Unless the shape says otherwise, the counter is closer to its usual place than this (mm, scale). */
const REACH = [24, 0.1] as const;
/** The same number so often in a row is what the counter shows, an unlikely change takes longer. */
const [STEADY, UNLIKELY] = [3, 6];
/** Unreadable for so long: the camera has moved, or the place was not found well enough. */
const LOST = 10;

function range(from: number, to: number, step: number): number[] {
  return Array.from({length: Math.floor((to - from) / step) + 1}, (_, i) => from + i * step);
}

/**
 * Colours of the end of the cabinet, level with the bar: `ROWS` samples across for every millimetre.
 * Null if this part is not in the picture.
 */
export function cabinetEnd(
  detail: Detail,
  aspect: {width: number; height: number},
  projection: TableProjection,
  profile: TableProfile,
  team: Team,
  from: number,
  to: number,
): Strip | null {
  const {length: L, width: B, counter} = profile;
  const scale = {x: detail.width / aspect.width, y: detail.height / aspect.height};
  const flat = [
    {x: 0, y: from},
    {x: B, y: from},
    {x: B, y: to},
    {x: 0, y: to},
  ];
  const corners = flat.map(({x: u, y: v}): Point => {
    const p = projection.toImageAtHeight(
      team === 'home' ? {x: -v, y: B - u} : {x: L + v, y: u},
      counter!.z,
    );
    return {x: p.x * scale.x, y: p.y * scale.y};
  });
  const toImage = computeHomography(flat, corners);
  const [x0, y0, x1, y1] = [
    Math.floor(Math.min(...corners.map((p) => p.x))) - 1,
    Math.floor(Math.min(...corners.map((p) => p.y))) - 1,
    Math.ceil(Math.max(...corners.map((p) => p.x))) + 2,
    Math.ceil(Math.max(...corners.map((p) => p.y))) + 2,
  ];
  const left = Math.max(0, x0);
  const top = Math.max(0, y0);
  const width = Math.min(detail.width, x1) - left;
  const height = Math.min(detail.height, y1) - top;
  if (width < 8 || height < 2) return null;
  const {data: pixels} = detail.cut(left, top, width, height);
  const rows = Math.round(to - from);
  const columns = Math.round(B);
  // Outside the picture stays NaN.
  const data = new Float32Array(rows * columns * CHANNELS).fill(NaN);
  for (let v = 0, o = 0; v < rows; v++)
    for (let u = 0; u < columns; u++, o += CHANNELS) {
      const p = applyHomography(toImage, {x: u + 0.5, y: from + v + 0.5});
      const [x, y] = [p.x - left - 0.5, p.y - top - 0.5];
      if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) continue;
      const [ix, iy] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - ix, y - iy];
      const i = (iy * width + ix) * 4;
      for (let c = 0; c < CHANNELS; c++)
        data[o + c] =
          (pixels[i + c]! * (1 - fx) + pixels[i + 4 + c]! * fx) * (1 - fy) +
          (pixels[i + width * 4 + c]! * (1 - fx) + pixels[i + width * 4 + 4 + c]! * fx) * fy;
    }
  return {rows, data};
}

const beadsOf = ({groups}: CounterShape) => groups.reduce((sum, n) => sum + n);

/** Stretches of one colour if `count` beads are at the right stop: from, to, group. */
function stretches(shape: CounterShape, count: number, scale: number, middle: number) {
  const {left, right, bead, groups, fixed = []} = shape;
  const colours = groups.flatMap((n, group) => Array<number>(n).fill(group + 1));
  const staying = colours.length - count;
  const list: (readonly [number, number, number])[] = [
    [left + staying * bead, right - count * bead, BARE],
    // Whatever holds the bar has colours of its own. It shows where the bar ends.
    [right, right + STOP, RIGHT_STOP],
    ...(fixed.length ? fixed : [[left - STOP, left, LEFT_STOP] as const]),
  ];
  colours.forEach((group, k) => {
    const from = k < staying ? left + k * bead : right - (colours.length - k) * bead;
    const last = list.at(-1)!;
    if (k && k !== staying && last[2] === group) list.splice(-1, 1, [last[0], from + bead, group]);
    else list.push([from, from + bead, group]);
  });
  const at = (x: number) => Math.round((x - middle) * scale + middle);
  return list.map(([from, to, group]): [number, number, number] => [at(from), at(to), group]);
}

/**
 * Compares every possible number of beads with the strip. The right one leaves the least variation
 * of colour within the beads of one group and the bare part of the bar.
 */
export function readBeads(
  {rows, data}: Strip,
  shape: CounterShape,
  /** Row of the strip where `shape.y` is. */
  axis: number,
  place: Place | null,
): Reading | null {
  const total = beadsOf(shape);
  const [sideways, stretch] = shape.reach ?? REACH;
  const columns = data.length / rows / CHANNELS;
  const size = ROWS * CHANNELS;
  const around = (key: keyof Place) =>
    place ? NEAR[key].map((step) => place[key] + step) : WIDE[key];
  const xs = around('dx').map(Math.round);
  const models = around('scale').map((scale) => ({
    scale,
    numbers: Array.from({length: total + 1}, (_, count) =>
      stretches(shape, count, scale, columns / 2),
    ),
  }));
  let best: Reading | null = null;
  let value = -Infinity;
  const sums = new Float64Array((columns + 1) * size);
  const squares = new Float64Array(columns + 1);
  /** Columns up to here that are partly outside the picture. */
  const holes = new Uint16Array(columns + 1);
  const group = new Float64Array((BARE + 1) * (size + 2));
  const thick = (2 * shape.half) / ROWS;
  for (const dy of around('dy')) {
    const top = Math.round(axis + dy - shape.half);
    if (top < 0 || top + 2 * shape.half > rows) continue;
    // Sums from the left edge on, so the sum over a run is one subtraction.
    for (let x = 0; x < columns; x++) {
      let square = 0;
      let hole = 0;
      for (let k = 0; k < ROWS; k++)
        for (let c = 0; c < CHANNELS; c++) {
          let mean = 0;
          for (let j = 0; j < thick; j++)
            mean += data[((top + k * thick + j) * columns + x) * CHANNELS + c]!;
          mean /= thick;
          if (Number.isNaN(mean)) mean = hole = 1;
          const i = k * CHANNELS + c;
          sums[(x + 1) * size + i] = sums[x * size + i]! + mean;
          square += mean * mean;
        }
      squares[x + 1] = squares[x]! + square;
      holes[x + 1] = holes[x]! + hole;
    }
    for (const {scale, numbers} of models)
      for (const dx of xs) {
        const rests = numbers.map((parts) => {
          group.fill(0);
          let whole = 0;
          let n = 0;
          for (const [from, to, g] of parts) {
            const [a, b] = [from + dx, to + dx];
            if (a < 0 || b > columns || holes[b] !== holes[a]) return null;
            const o = g * (size + 2);
            for (let i = 0; i < size; i++)
              group[o + i]! += sums[b * size + i]! - sums[a * size + i]!;
            group[o + size]! += squares[b]! - squares[a]!;
            group[o + size + 1]! += b - a;
            whole += squares[b]! - squares[a]!;
            n += b - a;
          }
          let within = whole;
          let across = whole;
          for (let i = 0; i < size; i++) {
            let sum = 0;
            for (let g = 1; g <= BARE; g++) {
              const o = g * (size + 2);
              const count = group[o + size + 1]!;
              if (!count) continue;
              within -= group[o + i]! ** 2 / count;
              sum += group[o + i]!;
            }
            across -= sum ** 2 / n;
          }
          return {rest: within / Math.max(1e-6, across), spread: across / n};
        });
        if (rests.some((r) => !r)) continue;
        const order = rests.map((r, count) => ({count, ...r!})).sort((a, b) => a.rest - b.rest);
        const [first, second] = [order[0]!, order[1]!];
        const margin = second.rest / Math.max(1e-6, first.rest);
        // While searching, a plain or one-sided surface must not win over the beads.
        const score = place
          ? -first.rest
          : (1 - 1.5 * first.rest) *
            first.spread *
            Math.min(MAX_MARGIN, margin) *
            Math.max(0, 1 - (dx / sideways) ** 2) *
            Math.max(0, 1 - ((scale - 1) / stretch) ** 2);
        if (score <= value) continue;
        value = score;
        best = {count: first.count, rest: first.rest, margin, dx, dy, scale};
      }
  }
  return best;
}

/** Finds the counter of one end in one camera. */
class CounterPlace {
  private found: Reading[] = [];
  private origin: Place | null = null;
  /** Null while it is being searched. */
  place: Place | null = null;
  /** Last time it could be read. */
  readAt = 0;

  /** The number of beads, null while the counter is covered or not found yet. */
  read(strip: Strip, shape: CounterShape, axis: number, time: number): number | null {
    if (!this.place) {
      const rough = readBeads(strip, shape, axis, null);
      const fine = rough && readBeads(strip, shape, axis, rough);
      if (fine && this.clear(fine)) this.search(fine);
      this.readAt = time;
      return null;
    }
    const reading = readBeads(strip, shape, axis, this.place);
    if (!reading || !this.clear(reading)) {
      if (time - this.readAt > LOST) this.place = null;
      return null;
    }
    this.readAt = time;
    for (const key of ['dx', 'dy', 'scale'] as const) {
      const [middle, leash] = [this.origin![key], LEASH[key]];
      const next = this.place[key] + FOLLOW * (reading[key] - this.place[key]);
      this.place[key] = Math.max(middle - leash, Math.min(middle + leash, next));
    }
    return reading.count;
  }

  private clear = ({rest, margin}: Reading) => rest < MAX_REST && margin > MIN_MARGIN;

  /** Several pictures must agree, as a hand or a picture on the table can look like beads. */
  private search(reading: Reading): void {
    this.found = [...this.found.slice(1 - SEARCHES), reading];
    const near = (a: Place, b: Place) =>
      Math.abs(a.dx - b.dx) <= 6 &&
      Math.abs(a.dy - b.dy) <= 6 &&
      Math.abs(a.scale - b.scale) < 0.04;
    const group = this.found
      .map((a) => this.found.filter((b) => near(a, b)))
      .reduce((a, b) => (b.length > a.length ? b : a));
    if (group.length < AGREE) return;
    const median = (key: keyof Place) =>
      group.map((r) => r[key]).sort((a, b) => a - b)[group.length >> 1]!;
    this.place = {dx: median('dx'), dy: median('dy'), scale: median('scale')};
    this.origin = {...this.place};
    this.found = [];
  }
}

/**
 * Turns single readings into goals. Beads may be counted from either side.
 *
 * A place that is off by a bead shows numbers that look right but never all beads on one side. So
 * the count is only trusted from the first bead that leaves a full side.
 */
export class BeadCount {
  /** Number the counter shows for sure, and the side all beads started from. */
  private count: number | null = null;
  private base: number | null = null;
  private recent: number[] = [];

  constructor(private readonly beads: number) {}

  add(count: number): {goals: number; reset: boolean} | null {
    this.recent = this.recent.at(-1) === count ? [...this.recent, count] : [count];
    if (this.recent.length < STEADY || count === this.count) return null;
    const {count: before, beads} = this;
    const full = (n: number | null) => n === 0 || n === beads;
    this.base ??= full(before) ? before : null;
    if (this.base === null || before === null) {
      this.count = count;
      return null;
    }
    const goals = Math.abs(count - this.base);
    const last = Math.abs(before - this.base);
    const step = goals - last;
    if (full(count) && step !== 1 && (last > 1 || goals === beads)) {
      this.count = this.base = count;
      return last > 1 ? {goals: 0, reset: true} : null;
    }
    // One goal was hidden, or a bead was moved back. Anything else is a misreading.
    const unlikely = (step === 2 || step === -1) && this.recent.length >= UNLIKELY;
    if (step !== 1 && !unlikely) return null;
    this.count = count;
    return {goals, reset: false};
  }
}

/** Reads the counters at both ends of the table about once per second. */
export class CounterReader {
  private readonly places = new Map<string, CounterPlace>();
  private readonly counts: Record<Team, BeadCount>;
  private last = -Infinity;
  /** One change per picture, the other counter's goes to the next one. */
  private readonly waiting: CounterEvent[] = [];

  constructor(
    private readonly shape: CounterShape,
    private readonly profile: TableProfile,
  ) {
    const beads = beadsOf(shape);
    this.counts = {home: new BeadCount(beads), away: new BeadCount(beads)};
  }

  /** Time for the next reading? */
  due(time: number): boolean {
    return time < this.last || time - this.last >= COUNTER_INTERVAL;
  }

  /** @param view number of the camera, each one shows the counters somewhere else */
  read(
    detail: Detail,
    size: {width: number; height: number},
    projection: TableProjection,
    view: number,
    time: number,
  ): CounterEvent | null {
    this.last = time;
    const {shape, profile} = this;
    for (const team of ['home', 'away'] as const) {
      const key = `${view} ${team}`;
      const place = this.places.get(key) ?? new CounterPlace();
      this.places.set(key, place);
      const steps = place.place ? NEAR.dy.map((step) => step + place.place!.dy) : WIDE.dy;
      const from = Math.max(0, Math.floor(shape.y - shape.half + steps[0]!));
      const to = Math.ceil(shape.y + shape.half + steps.at(-1)! + NEAR.dy.at(-1)!);
      const seen = cabinetEnd(detail, size, projection, profile, team, from, to);
      const count = seen && place.read(seen, shape, shape.y - from, time);
      const change = count === null ? null : this.counts[team].add(count);
      if (change) this.waiting.push({team, ...change});
    }
    return this.waiting.shift() ?? null;
  }
}
