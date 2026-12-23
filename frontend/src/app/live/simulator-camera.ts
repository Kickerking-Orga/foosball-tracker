import {tableCorners, type Calibration} from '../vision/calibration';
import {applyHomography, computeHomography, type Point} from '../vision/geometry';
import {floorCorners} from '../vision/rod-calibration';
import type {Rod, TableProfile} from '../vision/table';

/**
 * Free camera around the table centre. Azimuth 0° looks from behind the home goal, 90° from the
 * home players' side, 180° from behind the away goal, 270° from the away side.
 */
export interface CameraView {
  azimuth: number;
  /** Tilt above the table in degrees, 90 = straight from above. */
  elevation: number;
  /** 1 = whole table fits the picture. */
  zoom: number;
  /** Orbit radius in mm, recovered from perspective when aligning to a video. */
  distance?: number;
}

const CAMERA_DISTANCE = 1400;

export const OVERVIEW: CameraView = {azimuth: 90, elevation: 58, zoom: 1};

/** Match the source's orientation and foreshortening while keeping the whole cabinet in view. */
export function sourceView(
  profile: TableProfile,
  calibration: Calibration,
  aspect: number,
): CameraView {
  const {corners, rodEnds} = calibration;
  const projection = computeHomography(
    tableCorners(profile),
    floorCorners(profile, corners, rodEnds, aspect),
  );
  const x = profile.length / 2,
    y = profile.width / 2;
  const centre = applyHomography(projection, {x, y});
  // Local image displacement per mm along each axis at the centre, in equal units.
  const w = projection[6] * x + projection[7] * y + projection[8];
  const a = (aspect * (projection[0] - centre.x * projection[6])) / w;
  const b = (aspect * (projection[1] - centre.x * projection[7])) / w;
  const c = (projection[3] - centre.y * projection[6]) / w;
  const d = (projection[4] - centre.y * projection[7]) / w;
  // The screen y-axis points down. For this reflected map, the ratio of the two
  // singular values gives sin(elevation) independently of in-plane rotation.
  const sum = Math.hypot(a - d, b + c);
  const difference = Math.hypot(a + d, b - c);
  if (!(sum > difference)) return OVERVIEW;
  const elevation = (Math.asin((sum - difference) / (sum + difference)) * 180) / Math.PI;
  const azimuth = ((Math.atan2(a - d, -b - c) * 180) / Math.PI + 360) % 360;
  // The homography denominator is proportional to optical depth. Its relative
  // gradient at the centre equals cos(elevation) divided by camera distance.
  // A telephoto recording otherwise gets the perspective of a close-up camera.
  const gradient = Math.hypot(projection[6], projection[7]) / Math.abs(w);
  const cosine = Math.cos((elevation * Math.PI) / 180);
  const distance =
    cosine < 0.02 ? CAMERA_DISTANCE : Math.max(1100, Math.min(4400, cosine / gradient));
  return {azimuth, elevation: Math.max(10, elevation), zoom: 1, distance};
}

/** When the keeper swings inside the goal, the counter must sit behind the clear guard. */
export function recessedGoal(profile: TableProfile): boolean {
  return profile.rods[0]!.x < profile.figure.pivotToFoot;
}

export function counterDepth(profile: TableProfile): number {
  return recessedGoal(profile) ? 0.74 : 0.52;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * World-space shaft endpoints, far end first. A team's handle sits on its own side, and the
 * configured overhang is the minimum at full travel towards the handle.
 */
export function shaft(profile: TableProfile, rod: Rod, offset: number): [Vec3, Vec3] {
  const {width: W, rodHeight: z, cabinet} = profile;
  const direction = rod.team === 'home' ? -1 : 1;
  const y =
    W / 2 -
    direction * (W / 2 + cabinet.wallThickness + rod.travel + cabinet.farEndOverhang) +
    offset;
  return [
    {x: rod.x, y, z},
    {x: rod.x, y: y + direction * rod.length, z},
  ];
}

/**
 * The goalie has independent stops, far from the single figure. At full travel the
 * 15 mm bumper and its collar must sit at the bearing. Other stops hug the outer chest.
 */
export function bumperSeat(profile: TableProfile, rod: Rod, side: number): number {
  if (rod.role === 'goalie' && rod.figures.length === 1) {
    return (side < 0 ? 0 : profile.width) - side * (rod.travel + 22);
  }
  return (
    (side < 0 ? rod.figures[0]! : rod.figures.at(-1)!) + (side * profile.figure.chestWidth) / 2
  );
}

/** x direction of the head, or zero when the figure stands upright. */
export function tilt(rod: Rod, raised: boolean, raisedForward = false): number {
  if (!raised) return 0;
  return (rod.team === 'home' ? 1 : -1) * (raisedForward ? -1 : 1);
}

/** Same silhouette for pointer hit testing and for occlusion of the ball. */
export function figureBounds(
  profile: TableProfile,
  rod: Rod,
  y: number,
  lean: number,
): [Vec3, Vec3] {
  const {rodHeight: z, figure} = profile;
  const angle = (lean * Math.PI) / 2;
  const sin = Math.sin(angle),
    cos = Math.cos(angle);
  const xRadius = (Math.abs(cos) * figure.footDepth) / 2;
  const zRadius = (Math.abs(sin) * figure.footDepth) / 2;
  const x0 = -sin * figure.pivotToFoot;
  const x1 = sin * figure.headAbovePivot;
  const w = figure.chestWidth / 2;
  return [
    {x: rod.x + Math.min(x0, x1) - xRadius, y: y - w, z: z - cos * figure.pivotToFoot - zRadius},
    {
      x: rod.x + Math.max(x0, x1) + xRadius,
      y: y + w,
      z: z + cos * figure.headAbovePivot + zRadius,
    },
  ];
}

/** Fit the actual projected cabinet, including its front and a little space for the handles.
 * A bounding cylinder leaves most of a landscape canvas empty when viewed from the side. */
export function cabinetBounds(profile: TableProfile): Vec3[] {
  const {wallThickness: t, goalBoxDepth: d, wallHeight, frontDepth} = profile.cabinet;
  const {length: L, width: W} = profile;
  // Include the resting grips and not just the cabinet. A deliberately pulled-out handle
  // may leave the frame, but the camera must never reframe during play.
  const handles = profile.rods.flatMap((rod) =>
    shaft(profile, rod, 0).map((p) => ({
      ...p,
      y: p.y + Math.sign(p.y - W / 2) * profile.rodDiameter,
    })),
  );
  return [
    ...rectangle(-d, -t, L + d, W + t, wallHeight),
    ...rectangle(-d, -t, L + d, W + t, -frontDepth),
    ...handles,
  ];
}

/**
 * Pinhole camera orbiting the table centre, fitted so the given points fill the canvas (times
 * the zoom).
 */
export class Camera {
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly focal: number;
  readonly cx: number;
  readonly cy: number;

  constructor(width: number, height: number, target: Vec3, view: CameraView, fit: Vec3[]) {
    const e = (view.elevation * Math.PI) / 180;
    const a = (view.azimuth * Math.PI) / 180;
    const distance = view.distance ?? CAMERA_DISTANCE;
    const ground = {x: -Math.cos(a), y: -Math.sin(a), z: 0};
    this.position = {
      x: target.x + distance * Math.cos(e) * ground.x,
      y: target.y + distance * Math.cos(e) * ground.y,
      z: target.z + distance * Math.sin(e),
    };
    this.forward = normalize(sub(target, this.position));
    // Looking straight down there is no world "up": keep "away from the standpoint" at the top.
    const hint =
      Math.abs(this.forward.z) > 0.999 ? {x: -ground.x, y: -ground.y, z: 0} : {x: 0, y: 0, z: 1};
    this.right = normalize(cross(this.forward, hint));
    this.up = cross(this.right, this.forward);

    const raw = fit.map((p) => {
      const d = sub(p, this.position);
      const depth = dot(d, this.forward);
      return {x: dot(d, this.right) / depth, y: -dot(d, this.up) / depth};
    });
    const minX = Math.min(...raw.map((p) => p.x));
    const maxX = Math.max(...raw.map((p) => p.x));
    const minY = Math.min(...raw.map((p) => p.y));
    const maxY = Math.max(...raw.map((p) => p.y));
    const margin = 16;
    this.focal =
      view.zoom *
      Math.min((width - 2 * margin) / (maxX - minX), (height - 2 * margin) / (maxY - minY));
    this.cx = width / 2 - (this.focal * (minX + maxX)) / 2;
    this.cy = height / 2 - (this.focal * (minY + maxY)) / 2;
  }

  project(p: Vec3): Point {
    const d = sub(p, this.position);
    const depth = dot(d, this.forward);
    return {
      x: this.cx + (this.focal * dot(d, this.right)) / depth,
      y: this.cy - (this.focal * dot(d, this.up)) / depth,
    };
  }

  depth(p: Vec3): number {
    return dot(sub(p, this.position), this.forward);
  }

  /** Image pixels per mm for something at `p`, perpendicular to the line of sight. */
  scaleAt(p: Vec3): number {
    return this.focal / this.depth(p);
  }

  /** Intersects the line of sight through a canvas pixel with the horizontal plane at height z. */
  unproject(px: number, py: number, z: number): Point {
    const u = (px - this.cx) / this.focal;
    const v = (py - this.cy) / this.focal;
    const dir = {
      x: this.forward.x + this.right.x * u - this.up.x * v,
      y: this.forward.y + this.right.y * u - this.up.y * v,
      z: this.forward.z + this.right.z * u - this.up.z * v,
    };
    const t = (z - this.position.z) / dir.z;
    return {x: this.position.x + t * dir.x, y: this.position.y + t * dir.y};
  }

  /** Whether a box (grown by `margin`) lies on the line of sight between camera and `target`. */
  hides(target: Vec3, min: Vec3, max: Vec3, margin: number): boolean {
    const o = this.position;
    const d = sub(target, o);
    let t0 = 0;
    let t1 = 1;
    for (const axis of ['x', 'y', 'z'] as const) {
      const lo = min[axis] - margin;
      const hi = max[axis] + margin;
      if (Math.abs(d[axis]) < 1e-9) {
        if (o[axis] < lo || o[axis] > hi) {
          return false;
        }
        continue;
      }
      let a = (lo - o[axis]) / d[axis];
      let b = (hi - o[axis]) / d[axis];
      if (a > b) {
        [a, b] = [b, a];
      }
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 > t1) {
        return false;
      }
    }
    // Hitting the box only at the very end means the ball itself touches it, not that it is hidden.
    return t0 < 0.999;
  }
}

export function rectangle(x0: number, y0: number, x1: number, y1: number, z: number): Vec3[] {
  return [
    {x: x0, y: y0, z},
    {x: x1, y: y0, z},
    {x: x1, y: y1, z},
    {x: x0, y: y1, z},
  ];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return {x: a.x - b.x, y: a.y - b.y, z: a.z - b.z};
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x};
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  return {x: v.x / length, y: v.y / length, z: v.z / length};
}
