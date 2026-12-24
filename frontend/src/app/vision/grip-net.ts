import type {FrameData} from './color';
import type {FrameResult, TableProjection} from './frame-analyzer';
import {distance} from './geometry';
import type {ShotEvent} from './shot-detector';
import {AT_ROD} from './shot-style';
import {shaftEnds, type Rod, type TableProfile} from './table';

/** Section around the end of a handle, in pixels and on the table (mm). */
export const GRIP_SIZE = {width: 96, height: 64};
const AREA = {width: 330, height: 230};
/** Blue, green and red outside the picture, as in the training. */
const OUTSIDE = [90, 0, 90];
/** Its middle is this share of the handle inwards from the end. */
const INWARDS = 0.35;
/** A handle shorter than this (px) shows no hand. */
const MIN_HANDLE = 4;
/** Logits: fist, open hand, handle at the wrist, no hand, hidden. */
export type GripNet = (section: Float32Array) => Promise<Float32Array>;
const [OPEN, WRIST] = [1, 2];

/** Looks per second are enough, a grip changes slowly (s). */
const INTERVAL = 0.2;
/** Looks this long before a shot tell how it was held (s), at least so many. */
const [BEFORE_SHOT, MIN_LOOKS] = [1.3, 3];
/** One grip must be likelier than all others together. Otherwise the shot stays a pin shot. */
const SURE = 0.5;

/** The end of a handle, the rod level with the table on the right: blue, green, red planes. */
export function gripSection(
  {data, width, height}: FrameData,
  projection: TableProjection,
  profile: TableProfile,
  rod: Rod,
  /** How far the rod is moved (mm). */
  offset: number,
): Float32Array | null {
  const {handleLength} = profile.cabinet;
  const [far, end] = shaftEnds(profile, rod, offset);
  const outer = projection.rodToImage({x: rod.x, y: end});
  const inner = projection.rodToImage({x: rod.x, y: end - Math.sign(end - far) * handleLength});
  const pixels = distance(outer, inner);
  if (pixels < MIN_HANDLE) return null;
  const u = {x: (inner.x - outer.x) / pixels, y: (inner.y - outer.y) / pixels};
  const v = u.x < 0 ? {x: u.y, y: -u.x} : {x: -u.y, y: u.x};
  const middle = {x: outer.x + u.x * pixels * INWARDS, y: outer.y + u.y * pixels * INWARDS};
  if (middle.x < 0 || middle.y < 0 || middle.x >= width || middle.y >= height) return null;

  const plane = GRIP_SIZE.width * GRIP_SIZE.height;
  const section = new Float32Array(3 * plane);
  const perMm = pixels / handleLength;
  for (let row = 0, i = 0; row < GRIP_SIZE.height; row++) {
    const down = ((row + 0.5) / GRIP_SIZE.height - 0.5) * AREA.height * perMm;
    for (let column = 0; column < GRIP_SIZE.width; column++, i++) {
      const along = ((column + 0.5) / GRIP_SIZE.width - 0.5) * AREA.width * perMm;
      const x = middle.x + u.x * along + v.x * down - 0.5;
      const y = middle.y + u.y * along + v.y * down - 0.5;
      const [ix, iy] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - ix, y - iy];
      const inside = ix >= 0 && iy >= 0 && ix < width - 1 && iy < height - 1;
      const o = (iy * width + ix) * 4;
      for (let c = 0; c < 3; c++) {
        const k = o + 2 - c;
        section[c * plane + i] = inside
          ? (data[k]! * (1 - fx) + data[k + 4]! * fx) * (1 - fy) +
            (data[k + width * 4]! * (1 - fx) + data[k + width * 4 + 4]! * fx) * fy
          : OUTSIDE[c]!;
      }
    }
  }
  return section;
}

/** How the players hold the handle of the attack rod while the ball is there. */
export class GripWatch {
  private rod: Rod | null = null;
  private looks: {time: number; rod: number; open: number; wrist: number}[] = [];

  constructor(private readonly profile: TableProfile) {}

  async observe(
    net: GripNet,
    frame: FrameData,
    projection: TableProjection,
    {time, ball, tracked, rods}: FrameResult,
  ): Promise<void> {
    const p = ball ?? tracked;
    if (p) {
      const near = (rod: Rod) => rod.role === 'attack' && Math.abs(rod.x - p.x) <= AT_ROD;
      this.rod = this.profile.rods.find(near) ?? null;
    }
    // A hidden ball is still where it was. The oldest looks are of no use for any shot.
    this.looks = this.looks.filter((l) => l.time <= time && time - l.time <= 2 * BEFORE_SHOT);
    const last = this.looks.at(-1);
    if (!this.rod || (last && time - last.time < INTERVAL)) return;
    const {index} = this.rod;
    const pose = rods.find(({rod}) => rod.index === index);
    if (!pose?.seen.some(Boolean)) return;
    const offset = pose.figures[0]! - pose.rod.figures[0]!;
    const section = gripSection(frame, projection, this.profile, pose.rod, offset);
    if (!section) return;
    const logits = await net(section);
    const top = Math.max(...logits);
    const shares = Array.from(logits, (value) => Math.exp(value - top));
    const sum = shares.reduce((a, b) => a + b);
    this.looks.push({
      time,
      rod: index,
      open: shares[OPEN]! / sum,
      wrist: shares[WRIST]! / sum,
    });
  }

  /** The grip before a shot, undefined unless it is clear. */
  before({time, rod}: ShotEvent): 'open' | 'wrist' | undefined {
    const looks = this.looks.filter(
      (l) => l.rod === rod?.index && l.time <= time && time - l.time <= BEFORE_SHOT,
    );
    if (looks.length < MIN_LOOKS) return undefined;
    return (['open', 'wrist'] as const).find(
      (grip) => looks.reduce((sum, look) => sum + look[grip], 0) > SURE * looks.length,
    );
  }
}
