import type {FrameData} from './color';
import type {RodObservation} from './figure-detector';
import type {TableProjection} from './frame-analyzer';
import {distance, type Point} from './geometry';
import {contactTilt} from './occluded-ball';
import {attackDirection, type TableProfile} from './table';

interface Sample {
  p: Point;
  v: Point;
  time: number;
  rod: number;
  quality: number;
}

const directions = Array.from({length: 16}, (_, k) => ({
  x: Math.cos((k * Math.PI) / 8),
  y: Math.sin((k * Math.PI) / 8),
}));

/**
 * Follow the visible rim of a white ball when a shaft, foot or shadow breaks
 * its silhouette. Only a direct observation can seed this search. Nothing
 * inferred here is fed back to the velocity, shot or goal detector.
 */
export class CoveredTrack {
  private last: Sample | null = null;
  private lastEvidence = -Infinity;
  private reference?: Uint8ClampedArray;
  private previous?: Uint8ClampedArray;
  private referenceTime = -Infinity;
  private cover: {
    index: number;
    figure: number;
    y: number;
    p: Point;
    tilt: number;
    seen: number;
  } | null = null;

  constructor(
    private readonly profile: TableProfile,
    private readonly projection: TableProjection,
  ) {}

  get holding() {
    const c = this.cover;
    return c ? {rod: c.index, tilt: c.tilt} : undefined;
  }

  reset(): void {
    this.last = this.cover = null;
    this.lastEvidence = -Infinity;
    this.referenceTime = -Infinity;
  }

  observe(p: Point, v: Point, time: number, frame?: FrameData): void {
    // Freeze a view of the pitch as the ball approaches an occlusion.
    // A printed corner and a stationary reflection can both look like a rim.
    if (frame && (time - this.referenceTime > 0.18 || time < this.referenceTime)) {
      const reuse = this.previous;
      this.previous = this.referenceTime > -Infinity ? this.reference : undefined;
      this.reference =
        reuse?.length === frame.data.length ? reuse : new Uint8ClampedArray(frame.data.length);
      this.reference.set(frame.data);
      this.referenceTime = time;
    }
    this.lastEvidence = time;
    this.cover = null;
    this.last = {p, v, time, rod: -1, quality: 0};
  }

  estimate(frame: FrameData, rods: RodObservation[], time: number): Point | null {
    const last = this.last;
    if (!last || !rods.length) return null;
    const {profile, projection} = this;
    const radius = profile.ballDiameter / 2;
    const gap = time - last.time;
    const speed = Math.hypot(last.v.x, last.v.y);
    if (gap < 0 || gap > 0.21 || speed > 2600 || time - this.lastEvidence > 1.8) {
      this.reset();
      return null;
    }
    if (gap === 0) return last.quality > 0 || this.cover ? last.p : null;
    const contact = this.contact(frame, rods, last, time);
    if (contact) return contact;
    this.cover = null;
    const dt = Math.min(0.16, gap);
    const guess = {x: last.p.x + dt * last.v.x, y: last.p.y + dt * last.v.y};
    if (guess.y < radius) guess.y = radius + (radius - guess.y) * 0.6;
    if (guess.y > profile.width - radius)
      guess.y = profile.width - radius - (guess.y - profile.width + radius) * 0.6;
    if (guess.x < radius || guess.x > profile.length - radius) return null;
    const center = projection.ballToImage(guess);
    const r = radius * projection.pixelsPerMm(guess);
    if (r < 2) return null;
    const nearest = (o: RodObservation) =>
      distance(projection.rodToImage({x: o.rod.x, y: guess.y}), center);
    const rod = rods.reduce((a, b) => (nearest(a) < nearest(b) ? a : b));
    const pivot = projection.rodToImage({x: rod.rod.x, y: guess.y});
    const along = projection.rodToImage({x: rod.rod.x, y: guess.y + radius});
    const norm = distance(pivot, along);
    const nx = (along.y - pivot.y) / norm,
      ny = (pivot.x - along.x) / norm;
    const shaft = (x: number, y: number) => Math.abs((x - pivot.x) * nx + (y - pivot.y) * ny);
    const half = (r * profile.rodDiameter) / profile.ballDiameter;
    const {data, width, height} = frame;
    const light = (x: number, y: number) => {
      const i = 4 * (Math.floor(y) * width + Math.floor(x));
      const a = data[i]!,
        b = data[i + 1]!,
        c = data[i + 2]!;
      const low = Math.min(a, b, c);
      return Math.max(a, b, c) - low < 35 ? low : 0;
    };
    const ref = this.referenceTime > -Infinity ? this.reference : undefined;
    const alongShaft =
      Math.abs(last.v.y) > 250 && Math.abs(last.v.x) < 200 && shaft(center.x, center.y) < r * 1.6;
    const range = r * Math.min(3, 1.3 + (gap * speed) / radius);
    let best: Point | null = null;
    let high = 0;
    const step = Math.max(1, Math.round(r / 4));
    for (let i = -Math.floor(range); i <= range; i += step) {
      for (let j = -Math.floor(range); j <= range; j += step) {
        const x = Math.floor(center.x) + i + 0.5,
          y = Math.floor(center.y) + j + 0.5;
        const err = Math.hypot(x - center.x, y - center.y);
        if (err > range || x < 2 * r || x >= width - 2 * r || y < 2 * r || y >= height - 2 * r)
          continue;
        const near = shaft(x, y) < r + half;
        if (!near && light(x, y) < 119) continue;
        let good = 0,
          fresh = 0,
          visible = 0,
          contrast = 0,
          spill = 0;
        for (const d of directions) {
          const a = x + r * 0.68 * d.x,
            b = y + r * 0.68 * d.y;
          if (near && shaft(a, b) < half + 0.25) continue;
          visible++;
          const m = light(a, b);
          const outer = light(x + 1.4 * r * d.x, y + 1.4 * r * d.y);
          if (outer > 145) spill++;
          if (m < 120 || m - outer < 16) continue;
          good++;
          if (ref) {
            const j = 4 * (Math.floor(b) * width + Math.floor(a));
            const old = this.previous;
            if (
              m - Math.min(ref[j]!, ref[j + 1]!, ref[j + 2]!) >= 20 &&
              (!old || m - Math.min(old[j]!, old[j + 1]!, old[j + 2]!) >= 20)
            )
              fresh++;
          }
          contrast += Math.min(m - outer, 72);
        }
        if (good < 3 || good < 0.33 * visible || spill > 5) continue;
        if (ref && fresh < 2) continue;
        const p = projection.ballToTable({x, y});
        if (
          Math.min(p.y, profile.width - p.y) < radius * 0.7 ||
          Math.min(p.x, profile.length - p.x) < radius * 4
        )
          continue;
        // The bright edge of a sliding foot can intersect the search circle
        // while the actual ball rolls behind the rod. Retain the trajectory
        // unless a near-centred rim supports a change.
        if (alongShaft && Math.abs(p.x - guess.x) > radius) continue;
        const score = contrast / 16 + 1.5 * good - (err / r) * 6 - spill * 2;
        if (score > high) {
          high = score;
          best = p;
        }
      }
    }
    // At the goal the goalie, the white box outline and the polished lip
    // overlap. Do not follow a weak highlight along the end wall.
    const nearGoal = Math.min(guess.x, profile.length - guess.x) < 3 * profile.ballDiameter;
    if (best && high > (nearGoal ? 32 : 13)) {
      const v = {x: (best.x - last.p.x) / gap, y: (best.y - last.p.y) / gap};
      const weight = speed < 550 ? 0.23 : 0.54;
      // Along a shaft a rolling ball may pass beneath several figures. A
      // stationary reflection cannot brake or reverse it without new evidence.
      const rolling =
        Math.abs(last.v.y) > 120 &&
        Math.abs(last.v.x) < 200 &&
        Math.abs(last.v.y) < 850 &&
        shaft(center.x, center.y) < r * 1.6 &&
        Math.min(last.p.y, profile.width - last.p.y) > 2 * radius;
      if (rolling && high < 32 && (best.y - guess.y) * Math.sign(last.v.y) < 0) {
        best.y = guess.y;
        v.y = last.v.y * 0.99;
      }
      const next = {
        x: last.v.x * (1 - weight) + v.x * weight,
        y: last.v.y * (1 - weight) + v.y * weight,
      };
      this.last = {p: best, v: next, time, rod: rod.rod.index, quality: high};
      this.cover = null;
      return best;
    }
    if (
      gap < (nearGoal ? 0.04 : 0.125) &&
      (speed > 60 || last.quality > 0) &&
      (shaft(center.x, center.y) < r * 2.35 ||
        last.rod === rod.rod.index ||
        (speed > 350 && gap < 0.06))
    ) {
      return {...guess, y: Math.max(radius, Math.min(profile.width - radius, guess.y))};
    }
    return null;
  }

  /** A ball rolling along a shaft can come to rest directly behind one of
   * the five figures. Compare its visible rim and cast shadow to the same
   * part of the neighbouring figures. Neither the shaft nor a dark foot
   * alone is evidence for an indefinitely hidden ball. */
  private contact(
    frame: FrameData,
    rods: RodObservation[],
    last: Sample,
    time: number,
  ): Point | null {
    const c = this.cover;
    const {profile, projection} = this;
    const radius = profile.ballDiameter / 2;
    if (
      !c &&
      (last.quality === 0 ||
        time - this.lastEvidence < 0.12 ||
        Math.hypot(last.v.x, last.v.y) > 450)
    )
      return null;
    const row = rods.find((o) => o.rod.role === 'midfield' && o.rod.index === last.rod);
    if (!row || row.raised || time - last.time > 0.15) {
      this.cover = null;
      return null;
    }
    const k =
      c?.figure ??
      row.figures.findIndex((y, i) => row.seen[i] && Math.abs(last.p.y - y) < 2.5 * radius);
    const y = row.figures[k];
    if (
      k < 0 ||
      y === undefined ||
      !row.seen[k] ||
      (c && (c.index !== row.rod.index || Math.abs(c.y - y) > radius))
    ) {
      this.cover = null;
      return null;
    }
    const pivot = projection.rodToImage({x: row.rod.x, y});
    const foot = projection.ballToImage({x: row.rod.x, y});
    const separation = distance(pivot, foot);
    const r = radius * projection.pixelsPerMm(last.p);
    if (separation < r) return null;
    const dx = (r * (foot.x - pivot.x)) / separation,
      dy = (r * (foot.y - pivot.y)) / separation;
    // When the camera sees the back of the foot the shaft covers
    // the upper rim instead of the centre. Look further down the toe.
    const back = (projection.ballToTable(pivot).x - row.rod.x) * attackDirection(row.rod.team) < 0;
    const depth = back ? 1.05 : 0.32;
    const p = projection.ballToTable({x: pivot.x + dx * depth, y: pivot.y + dy * depth});
    const reach = Math.abs(p.x - row.rod.x);
    if (reach < radius || reach > profile.figure.pivotToFoot || distance(last.p, p) > 3.25 * radius)
      return null;
    const rim = (y: number) => {
      const center = projection.rodToImage({x: row.rod.x, y});
      const minAt = (u: number, v: number) => {
        const x = Math.floor(center.x + u * dx - v * dy);
        const yy = Math.floor(center.y + u * dy + v * dx);
        if (x < 0 || yy < 0 || x >= frame.width || yy >= frame.height) return 0;
        const i = (yy * frame.width + x) * 4;
        return Math.min(frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!);
      };
      let bright = 0,
        dark = 0;
      for (const v of [-0.35, 0, 0.35]) {
        bright += Math.max(minAt(0.95, v), minAt(1.13, v), minAt(1.25, v)) / 3;
        dark +=
          (back
            ? Math.min(minAt(2, v), minAt(2.26, v), minAt(2.5, v))
            : Math.min(minAt(1.56, v), minAt(1.78, v))) / 3;
      }
      return {bright, contrast: bright - dark};
    };
    const candidate = rim(y);
    const others = row.figures
      .filter((_, i) => row.seen[i] && i !== k)
      .map((f) => rim(f).contrast)
      .sort((a, b) => a - b);
    const baseline = others[Math.floor(others.length / 2)] ?? Infinity;
    const edge =
      candidate.bright >= (back && !c ? 90 : 78) &&
      candidate.contrast >= 48 &&
      candidate.contrast >= baseline + (back && c ? 10 : 16);
    if (!edge && (!c || time - c.seen > 0.21)) return null;
    const point = c ? {x: c.p.x, y: c.p.y + y - c.y} : {...p, y};
    const tilt = contactTilt(profile, point.x - row.rod.x, point.y - y);
    if (tilt === null) return null;
    if (edge) this.lastEvidence = time;
    this.cover = {index: row.rod.index, figure: k, y, p: point, tilt, seen: this.lastEvidence};
    this.last = {
      p: point,
      time,
      v: {x: 0, y: 0},
      rod: row.rod.index,
      quality: edge ? candidate.contrast : 0,
    };
    return point;
  }
}
