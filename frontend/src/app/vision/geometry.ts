export interface Point {
  x: number;
  y: number;
}

/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Projective transform mapping the four `src` points onto the four `dst` points
 * (direct linear transform with h33 = 1).
 */
export function computeHomography(src: readonly Point[], dst: readonly Point[]): Mat3 {
  if (src.length !== 4 || dst.length !== 4) {
    throw new Error('Homography needs exactly four point pairs');
  }
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const {x, y} = src[i]!;
    const {x: u, y: v} = dst[i]!;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinearSystem(a, b);
  return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, 1];
}

export function applyHomography(m: Mat3, p: Point): Point {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / w,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / w,
  };
}

export function invertMat3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) {
    throw new Error('Matrix is not invertible');
  }
  const inv = 1 / det;
  return [
    A * inv,
    -(b * i - c * h) * inv,
    (b * f - c * e) * inv,
    B * inv,
    (a * i - c * g) * inv,
    -(a * f - c * d) * inv,
    C * inv,
    -(a * h - b * g) * inv,
    (a * e - b * d) * inv,
  ];
}

/** Gaussian elimination with partial pivoting. */
export function solveLinearSystem(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) {
        pivot = row;
      }
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) {
      throw new Error('Degenerate point configuration');
    }
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const pivotRow = m[col]!;
    for (let row = 0; row < n; row++) {
      if (row === col) {
        continue;
      }
      const r = m[row]!;
      const factor = r[col]! / pivotRow[col]!;
      for (let k = col; k <= n; k++) {
        r[k]! -= factor * pivotRow[k]!;
      }
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** Convex hull (monotone chain), counter-clockwise in a y-up system. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const hull: Point[] = [];
    for (const p of list) {
      while (hull.length >= 2 && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) {
        hull.pop();
      }
      hull.push(p);
    }
    hull.pop();
    return hull;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/**
 * Homography of the plane at height `t` (0 = first plane, 1 = second plane) between two
 * parallel planes. For a pinhole camera both share the first two columns up to scale and the
 * third column is linear in the height, so after aligning the scale the matrices interpolate.
 */
export function interpolateHomography(a: Mat3, b: Mat3, t: number): Mat3 {
  // Least-squares scale that maps b's first two columns onto a's.
  const columns = [0, 1, 3, 4, 6, 7];
  const dot = columns.reduce((sum, i) => sum + a[i] * b[i], 0);
  const norm = columns.reduce((sum, i) => sum + b[i] * b[i], 0);
  const s = dot / norm;
  return a.map((value, i) => value + t * (s * b[i] - value)) as Mat3;
}

/** Point-in-convex-polygon test; works for either winding order. */
export function insideConvexPolygon(polygon: readonly Point[], p: Point): boolean {
  let sign = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross !== 0) {
      if (sign === 0) {
        sign = Math.sign(cross);
      }
      else if (Math.sign(cross) !== sign) {
        return false;
      }
    }
  }
  return true;
}

/** Squared relative change of scale per mm. */
const MIN_PERSPECTIVE = 2e-11;

type Vec3 = readonly [number, number, number];

/** A camera above a plane measured in mm: plane axes, normal and origin in camera coordinates. */
export interface PlaneCamera {
  focal: number;
  x: Vec3;
  y: Vec3;
  /** Unit normal pointing to the camera's side of the plane. */
  up: Vec3;
  origin: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Recovers the camera from the image of one plane, assuming square pixels and a centred lens.
 * After shifting the image origin to the principal point and multiplying the last row by the
 * focal length, the first two columns are orthogonal and equally long. Solve both constraints
 * for the focal length squared in least squares. Null for a nearly orthographic view.
 */
export function planeCamera(m: Mat3, width: number, height: number): PlaneCamera | null {
  const [g, h, i] = [m[6], m[7], m[8]];
  const column = (k: number): Vec3 => [
    m[k]! - (width / 2) * m[k + 6]!,
    m[k + 3]! - (height / 2) * m[k + 6]!,
    0,
  ];
  const [a, b, c] = [column(0), column(1), column(2)];
  const perspective = g * g + h * h;
  // Less than about 0.5 % change of scale over a whole metre cannot be measured.
  if (perspective < MIN_PERSPECTIVE * i * i) return null;
  const focal2 =
    ((dot(b, b) - dot(a, a)) * (g * g - h * h) - 4 * dot(a, b) * g * h) / perspective ** 2;
  if (!(focal2 > 0) || !Number.isFinite(focal2)) return null;
  const focal = Math.sqrt(focal2);
  const size = Math.sqrt((dot(a, a) + dot(b, b) + focal2 * perspective) / 2);
  // The plane lies in front of the lens.
  const scale = (i < 0 ? -1 : 1) / size;
  const unit = (v: Vec3, depth: number): Vec3 => [v[0] * scale, v[1] * scale, focal * depth * scale];
  const [x, y, origin] = [unit(a, g), unit(b, h), unit(c, i)];
  const normal: Vec3 = [
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0],
  ];
  const side = dot(normal, origin) > 0 ? -1 : 1;
  return {focal, x, y, up: [normal[0] * side, normal[1] * side, normal[2] * side], origin};
}

/** Where the camera stands over the plane. */
export function cameraOver({x, y, up, origin}: PlaneCamera): {x: number; y: number; z: number} {
  return {x: -dot(x, origin), y: -dot(y, origin), z: -dot(up, origin)};
}

/** Image of a point at height `z` above the plane. */
export function projectFrom(
  {focal, x, y, up, origin}: PlaneCamera,
  p: Point,
  z: number,
  width: number,
  height: number,
): Point {
  const at = (k: number) => x[k]! * p.x + y[k]! * p.y + up[k]! * z + origin[k]!;
  return {x: (focal * at(0)) / at(2) + width / 2, y: (focal * at(1)) / at(2) + height / 2};
}
