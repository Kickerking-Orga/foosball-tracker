import {colorDistance, sampleColor, type FrameData, type Rgb} from './color';
import type {RodObservation} from './figure-detector';
import type {TableProjection} from './frame-analyzer';
import {distance, type Point} from './geometry';
import type {ShotEvent} from './shot-detector';
import {shotStyle, type BallSample, type ShotStyle} from './shot-style';
import {attackDirection, type TableProfile, type Team} from './table';

/** Maximum interval between observations of the same hold (s). */
const MATCH_GAP = 0.2;
/** Follow the same visible foot through a brief complete occlusion, in seconds. */
const COVER_GAP = 0.45;
/** Seconds to bridge one missed edge or a figure briefly classified as raised. */
const EDGE_GAP = 0.16;
/** A defender spinning forward exposes the shaft immediately. */
const SHAFT_GAP = 0.075;
/** A single visible edge cannot sustain an estimate indefinitely (s). */
const PAIR_GAP = 0.75;
/** Dim pairs can follow a secure track but never keep it alive without fresh confirmation (s). */
const DIM_GAP = 4;
/** Only the last lateral movement before release is part of an estimated set-up. */
const RELEASE_WINDOW = 0.25;

interface Edges {
  strong: boolean;
  paired: boolean;
  shadow: boolean;
  score: number;
}

interface Candidate extends Edges {
  p: Point;
  rod: number;
  figure: number;
  /** Zero under the foot, ±1 beside the foot and behind the shaft. */
  side: number;
}

type Observation = Pick<Candidate, 'p' | 'rod' | 'figure' | 'side'> & {
  time: number;
  figureY: number;
};

function sameHold(a: Candidate, b: Candidate | Observation): boolean {
  return a.rod === b.rod && a.figure === b.figure && a.side === b.side;
}

/**
 * Partial white ball edges on opposite sides of a foot or shaft. These estimates can
 * explain the set-up of a measured shot, but are never samples for velocity or goals.
 */
export class OccludedBall {
  private last: Observation | null = null;
  private pending: (Candidate & {time: number}) | null = null;
  private releasedAt = -Infinity;
  private strongAt = -Infinity;
  private pairedAt = -Infinity;
  private history: BallSample[] = [];

  constructor(
    private readonly profile: TableProfile,
    private readonly projection: TableProjection,
  ) {}

  reset(): void {
    this.last = null;
    this.pending = null;
    this.pairedAt = -Infinity;
    this.strongAt = -Infinity;
    this.releasedAt = -Infinity;
    this.history = [];
  }

  /** A track restart can simply be the same ball coming out from under the foot. */
  matches(point: Point, time: number): boolean {
    return (
      !!this.last &&
      this.last.time > this.releasedAt &&
      time - this.last.time <= COVER_GAP &&
      distance(point, this.last.p) <= this.profile.ballDiameter
    );
  }

  /** A merely carried-forward position cannot set up a future shot. */
  confirmedAt(time: number): boolean {
    return this.pairedAt === time;
  }

  /**
   * Resolve a toe contact from a measured or estimated ball. Only an actual slow
   * measurement can seed a hold. Never re-seed from a prediction of our own.
   */
  holding(
    p: Point,
    rods: RodObservation[],
    measuredAt?: number,
  ): {rod: number; tilt: number} | undefined {
    const {profile} = this;
    const radius = profile.ballDiameter / 2;
    for (const {rod, figures, raised, seen} of rods) {
      if (rod.role !== 'attack' && rod.role !== 'defense') continue;
      const dx = p.x - rod.x;
      if (Math.abs(dx) < radius || Math.abs(dx) > profile.figure.pivotToFoot) continue;
      const figure = figures.findIndex(
        (y) => Math.abs(p.y - y) < radius + profile.figure.footWidth / 2,
      );
      if (figure < 0 || !seen[figure] || (raised && measuredAt !== undefined)) continue;
      const figureY = figures[figure]!;
      const tilt = contactTilt(profile, dx, p.y - figureY);
      if (tilt === null) continue;
      if (measuredAt !== undefined) {
        this.last = {
          p,
          rod: rod.index,
          figure,
          side: 0,
          time: measuredAt,
          figureY,
        };
        this.strongAt = this.pairedAt = measuredAt;
      }
      return {rod: rod.index, tilt};
    }
    return;
  }

  estimate(
    frame: FrameData,
    rods: RodObservation[],
    colors: Record<Team, Rgb>,
    time: number,
    lastBall: Point | null,
    streaks: Point[] = [],
    motion?: {speed: number; rim: Point | null},
  ): Point | null {
    if (time - this.releasedAt < MATCH_GAP) return null;
    const radius = this.profile.ballDiameter / 2;
    const recent =
      this.last && time - this.last.time <= COVER_GAP && this.releasedAt < this.last.time
        ? this.last
        : null;
    const speed = motion?.speed ?? 0;
    // The moving rim is a local hint for a partly visible side hold. It
    // must not suppress a new two-sided observation after the ball rolls on.
    const sideAnchor = motion?.rim ?? lastBall;
    const candidates = this.candidates(
      frame,
      rods,
      colors,
      recent,
      speed < 380 ? sideAnchor : null,
    );
    const held = recent && candidates.find((c) => sameHold(c, recent));
    // A streak departing along the ball's line can invalidate a stale pose before
    // enough samples exist to classify a flight. It never counts as a shot here.
    const rod = recent && rods.find((o) => o.rod.index === recent.rod)?.rod;
    if (
      recent &&
      rod &&
      !held?.paired &&
      streaks.some(
        (p) =>
          (p.x - recent.p.x) * attackDirection(rod.team) > 3 * radius &&
          Math.min(p.x, this.profile.length - p.x) > 2 * radius &&
          Math.abs(p.y - recent.p.y) < 2 * radius,
      )
    ) {
      this.releasedAt = time;
      this.pending = null;
      return null;
    }
    let pick =
      recent &&
      held &&
      distance(held.p, recent.p) < radius * (held.strong ? 4 : 2.5) &&
      (held.strong ||
        (time - this.strongAt <= DIM_GAP &&
          (held.paired || held.shadow || time - this.pairedAt <= PAIR_GAP)))
        ? held
        : null;
    // A cold start (e.g. seeking directly into a hold) needs two matching pairs.
    // After losing a measured ball, reject unrelated markings at a distant figure.
    if (!pick) {
      const pending = this.pending;
      const best = candidates.find(
        // A ball rolling behind the shaft briefly shows two edges beside
        // each passing foot. Wait for it to slow before assuming a side hold.
        (c) => {
          const anchor = c.side ? sideAnchor : lastBall;
          return (
            c.strong &&
            (!c.side || speed < (c.shadow ? 380 : 300)) &&
            (!anchor || distance(c.p, anchor) < radius * 3.5)
          );
        },
      );
      this.pending = best ? {...best, time} : null;
      if (best) {
        const nearMeasurement = lastBall && distance(best.p, lastBall) < 1.6 * radius;
        const repeated =
          pending &&
          time - pending.time <= MATCH_GAP &&
          sameHold(pending, best) &&
          distance(best.p, pending.p) < radius;
        if ((nearMeasurement && best.paired) || repeated) pick = best;
      }
    }
    if (!pick) return recent && this.follow(frame, recent, rods, colors, time);
    this.pending = null;
    if (!recent || !sameHold(pick, recent)) this.history = [];
    if (pick.strong) this.strongAt = time;
    if (pick.paired) this.pairedAt = time;
    const figureY = rods.find((o) => o.rod.index === pick.rod)!.figures[pick.figure]!;
    this.last = {...pick, time, figureY};
    if (this.history.at(-1)?.t !== time) this.history.push({p: pick.p, t: time});
    while (this.history.length && time - this.history[0]!.t > 1) this.history.shift();
    return pick.p;
  }

  /** Move with the same observed figure, without refreshing any evidence timer. */
  private follow(
    frame: FrameData,
    last: Observation,
    rods: RodObservation[],
    colors: Record<Team, Rgb>,
    time: number,
  ): Point | null {
    const o = rods.find((o) => o.rod.index === last.rod);
    const gap = time - last.time;
    const grace = last.side ? SHAFT_GAP : EDGE_GAP;
    if (!o?.seen[last.figure]) return gap <= grace ? last.p : null;
    const shift = o.figures[last.figure]! - last.figureY;
    if (Math.abs(shift) > 1.25 * this.profile.ballDiameter) return null;
    if (o.raised) return gap <= grace ? last.p : null;
    const next = {x: last.p.x, y: last.p.y + shift};
    const radius = this.profile.ballDiameter / 2;
    if (next.y < radius || next.y > this.profile.width - radius) return null;
    if (gap <= grace) return next;
    // The projected foot must actually hide the ball. A rod alone, a distant
    // figure or a stale position remembered by FigureLocator cannot justify it.
    if (time - this.pairedAt > PAIR_GAP) return null;
    const center = this.projection.ballToImage(next);
    const color = sampleColor(frame, center.x, center.y, 0);
    return color && colorDistance(color.r, color.g, color.b, colors[o.rod.team]) < 30 ? next : null;
  }

  style(event: ShotEvent): ShotStyle | undefined {
    if (
      !this.last ||
      this.last.rod !== event.rod?.index ||
      Math.abs(event.time - this.last.time) > RELEASE_WINDOW
    )
      return;
    // A held ball often rocks back and forth for seconds. A distant sample can
    // reverse the inferred direction. Ignore any estimate from after launch too.
    const setup = this.history.filter(
      (s) => s.t >= event.time - RELEASE_WINDOW && s.t <= event.time,
    );
    if (setup.length < 3) return;
    const style = shotStyle(event, setup);
    // A front pin can sit behind a shaft in the image. Use the actual depth
    // and lateral foot contact, not the orientation of the visible crescents.
    const underFoot =
      Math.abs(this.last.p.y - this.last.figureY) <=
      this.profile.figure.footWidth / 2 + this.profile.ballDiameter / 4;
    return style ? {...style, pinned: style.pinned && underFoot, estimated: true} : undefined;
  }

  private candidates(
    frame: FrameData,
    rods: RodObservation[],
    colors: Record<Team, Rgb>,
    recent: Observation | null,
    lastBall: Point | null,
  ): Candidate[] {
    const {profile, projection} = this;
    const radius = profile.ballDiameter / 2;
    // Horizontal reach of the near edge of a tilted foot touching the top of the ball.
    const height = profile.rodHeight - profile.ballDiameter;
    const reach =
      Math.sqrt(Math.max(0, profile.figure.pivotToFoot ** 2 - height ** 2)) -
      profile.figure.footDepth / 2;
    const result: Candidate[] = [];
    for (const {rod, figures, raised, seen} of rods) {
      if (raised || (rod.role !== 'attack' && rod.role !== 'defense')) continue;
      for (const [figure, y] of figures.entries()) {
        if (!seen[figure]) continue;
        const p = {x: rod.x + attackDirection(rod.team) * reach, y};
        const pivot = projection.rodToImage({x: rod.x, y});
        const next = projection.rodToImage({x: rod.x, y: y + radius});
        // Unit of the search grid: one projected ball radius along the rod.
        const scale = (radius * projection.pixelsPerMm(p)) / distance(pivot, next);
        const dx = (next.x - pivot.x) * scale;
        const dy = (next.y - pivot.y) * scale;
        const center = projection.ballToImage(p);
        // Where the shaft would cover the pin as well the two edges are ambiguous.
        const separation = Math.abs((center.x - pivot.x) * dy - (center.y - pivot.y) * dx);
        if (separation > 0.85 * (dx * dx + dy * dy)) {
          const color = colors[rod.team];
          // A dark boot crossing a painted arc exposes a small white patch
          // on either side. Require real edge contrast before starting a pin.
          const acquiring =
            (rod.role === 'defense' || Math.max(color.r, color.g, color.b) < 80) &&
            (recent?.rod !== rod.index || recent.figure !== figure);
          const edges = pairedEdges(frame, center, dx, dy, colors[rod.team], acquiring);
          if (edges) result.push({...edges, p, rod: rod.index, figure, side: 0});
        }

        // A ball touching the side of the foot can be hidden behind the shaft. Search
        // across the shaft and undo parallax before checking the figure can reach it.
        for (const side of [-1, 1]) {
          const shift = side * 1.4;
          const beside = {x: pivot.x + dx * shift, y: pivot.y + dy * shift};
          const point = projection.ballToTable(beside);
          if (
            Math.abs(point.x - rod.x) > profile.figure.pivotToFoot ||
            point.y < radius ||
            point.y > profile.width - radius
          )
            continue;
          let edges = pairedEdges(frame, beside, -dy, dx, null);
          const following =
            recent?.rod === rod.index && recent.figure === figure && recent.side === side;
          const known = following || (!!lastBall && distance(lastBall, point) < 3 * radius);
          const further = {x: beside.x + side * 2.2 * dx, y: beside.y + side * 2.2 * dy};
          if (edges?.paired && !known && brightSides(frame, further, -dy, dx)) continue;
          // A tilted view can show one crescent above the metal shaft and
          // only the ball's shadow below it. A known nearby track is required.
          if (!edges?.paired && known) {
            const floor = projection.ballToImage({x: rod.x, y});
            const normal = (floor.y - pivot.y) * dx - (floor.x - pivot.x) * dy;
            if (
              Math.abs(normal) > dx * dx + dy * dy &&
              shadedRim(frame, beside, dx, dy, Math.sign(normal))
            )
              edges = {strong: true, paired: false, shadow: true, score: 85};
          }
          if (edges) result.push({...edges, p: point, rod: rod.index, figure, side});
        }
      }
    }
    return result.sort((a, b) => b.score - a.score);
  }
}

/** Look perpendicular to the rod, independent of the camera orientation.
 * Require a compact bright arc, a dark contact shadow and clear field
 * beyond both edges. A bright strip on the shaft alone cannot satisfy it. */
function shadedRim(
  {width, height, data}: FrameData,
  center: Point,
  dx: number,
  dy: number,
  sign: number,
): boolean {
  const sample = (u: number, v: number) => {
    const x = Math.floor(center.x + u * dx - v * sign * dy);
    const y = Math.floor(center.y + u * dy + v * sign * dx);
    if (x < 0 || x >= width || y < 0 || y >= height) return NaN;
    const i = 4 * (x + y * width);
    const a = data[i]!,
      b = data[i + 1]!,
      c = data[i + 2]!;
    return Math.max(a, b, c) - Math.min(a, b, c) < 36 ? Math.min(a, b, c) : NaN;
  };
  let hits = 0;
  for (const u of [-0.45, -0.2, 0, 0.2, 0.45]) {
    const bright = Math.max(sample(u, -0.72), sample(u, -0.94));
    const shade = Math.min(sample(u, 1.08), sample(u, 1.31));
    if (
      bright >= 158 &&
      shade <= 68 &&
      bright - sample(u, -1.62) > 35 &&
      sample(u, 1.9) - shade > 32
    )
      hits++;
  }
  return hits >= 1;
}

/** A painted line along a bright shaft looks like two edges of a ball, but goes on beyond it. */
function brightSides(
  {width, height, data}: FrameData,
  center: Point,
  dx: number,
  dy: number,
): boolean {
  const bright = (u: number) => {
    const x = Math.floor(center.x + dx * u);
    const y = Math.floor(center.y + dy * u);
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const i = 4 * (y * width + x);
    return Math.min(data[i]!, data[i + 1]!, data[i + 2]!) >= 121;
  };
  return [-1, 1].every((side) => [0.4, 0.6, 0.8, 1, 1.2].some((u) => bright(side * u)));
}

/**
 * Sweep short chords across the projected disk, allowing for calibration error.
 * Each white crescent must be brighter than both the occluder and the field just
 * outside the ball. For a pin the middle must also match the observed figure's
 * colour. This rejects a mark on the table or an opponent's raised foot.
 */
function pairedEdges(
  {width, height, data}: FrameData,
  center: Point,
  dx: number,
  dy: number,
  foot: Rgb | null,
  requireContrast = false,
): Edges | null {
  const offset = (u: number, v: number) => {
    const x = Math.floor(center.x + dx * u - dy * v);
    const y = Math.floor(center.y + dy * u + dx * v);
    return x < 0 || y < 0 || x >= width || y >= height ? -1 : (y * width + x) * 4;
  };
  const white = (i: number) => (i < 0 ? NaN : Math.min(data[i]!, data[i + 1]!, data[i + 2]!));
  let best: Edges | null = null;
  for (const v of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const sample = (u: number) => white(offset(u, v));
    for (const u of [-0.25, 0, 0.25]) {
      const i = offset(u, v);
      if (i < 0) continue;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      // A shiny shaft is near neutral. A coloured centre here is often a figure
      // turning in front of two white markings, even on a completely empty field.
      if (foot ? colorDistance(r, g, b, foot) > 36 : Math.max(r, g, b) - Math.min(r, g, b) > 36)
        continue;
      const mid = Math.min(r, g, b);
      const side = (sign: number) =>
        Math.max(sample(u + sign * 0.58), sample(u + sign * 0.78), sample(u + sign * 0.98));
      const first = side(-1);
      const second = side(1);
      const left = first - Math.max(mid, sample(u - 1.42));
      const right = second - Math.max(mid, sample(u + 1.42));
      const bright = Math.max(first, second);
      const dim = Math.min(first, second);
      const weaker = Math.min(left, right);
      const stronger = Math.max(left, right);
      // A shaft hides less of the disk, so require stronger edges to rule out glare.
      const strong = foot
        ? bright >= 130 && dim >= 111 && weaker >= (requireContrast ? 45 : 16)
        : bright >= 158 && dim >= 121 && weaker >= 24 && stronger >= 50;
      if (!strong && !(bright >= 129 && stronger > 27)) continue;
      const score = weaker + 0.25 * stronger + (strong ? 100 : 0);
      const paired = strong || (bright >= 130 && dim >= 110 && weaker >= 12 && stronger >= 36);
      if (!best || score > best.score) {
        // A rolling pin can conceal one crescent entirely. A bright rim at a
        // coloured foot, with a dark shadow just outside the disk, supports an
        // existing hold for a limited time. It cannot start one or a flight.
        const shadow =
          !!foot &&
          bright >= 144 &&
          stronger >= 48 &&
          Math.min(white(offset(0, 1.3)), white(offset(0, -1.3))) < 55;
        best = {strong, paired, shadow, score};
      }
    }
  }
  return best;
}

/**
 * Rotate a rectangular foot until its face or low corner touches the ball.
 * Project the ball onto the nearest side of the foot before solving the tangent
 * in the length/height plane. The head moves in the opposite direction.
 */
export function contactTilt(profile: TableProfile, dx: number, dy: number): number | null {
  const {footWidth, footDepth, pivotToFoot} = profile.figure;
  const radius = profile.ballDiameter / 2;
  const lateral = Math.max(0, Math.abs(dy) - footWidth / 2);
  const section = Math.sqrt(Math.max(0, radius ** 2 - lateral ** 2));
  const vertical = profile.rodHeight - radius;
  const distance = Math.hypot(dx, vertical);
  const half = footDepth / 2;
  const corner = Math.hypot(pivotToFoot, half);
  if (distance > corner + section || distance <= half + section) return null;
  const direction = Math.atan2(Math.abs(dx), vertical);
  const face = Math.asin((section + half) / distance);
  const tangent =
    distance * Math.cos(face) <= pivotToFoot
      ? face
      : Math.atan2(half, pivotToFoot) +
        Math.acos(
          Math.min(1, (corner ** 2 + distance ** 2 - section ** 2) / (2 * corner * distance)),
        );
  return (-Math.sign(dx) * ((direction + tangent) * 2)) / Math.PI;
}
