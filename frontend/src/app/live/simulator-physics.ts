import {goalMouth, type TableProfile, type Team} from '../vision/table';

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const RAMP_ACCELERATION = 600;
const ROLLING_FRICTION = 0.45;
const WALL_RESTITUTION = 0.8;
const POST_RESTITUTION = 0.5;
const FIGURE_RESTITUTION = 0.6;
// Pointer jumps should never accelerate a ball without bound (mm/s).
const MAX_ROD_SPEED = 6000;

/** Advances one frame in table millimetres. Returns the scoring team after a full line crossing. */
export function stepBall(
  profile: TableProfile,
  ball: Ball,
  dt: number,
  previous: readonly number[],
  offsets: readonly number[],
  raised: readonly boolean[],
): Team | null {
  if (dt <= 0) return null;
  const {length: L, width: W, figure} = profile;
  const mouth = goalMouth(profile);
  const r = profile.ballDiameter / 2;
  const hx = figure.footDepth / 2,
    hy = figure.footWidth / 2;
  // Resolve the relative motion of the ball and each sliding rod, including a fast swipe
  // across a ball that was at rest when the frame began.
  const shifts = offsets.map((offset, i) => offset - previous[i]!);
  const travel = Math.max(...shifts.map(Math.abs), 0);
  const distance = Math.hypot(ball.vx, ball.vy) * dt + travel;
  const steps = Math.max(1, Math.ceil(distance / (r * 0.3)));
  const h = dt / steps;
  for (let n = 1; n <= steps; n++) {
    ball.x += ball.vx * h;
    ball.y += ball.vy * h;

    if (ball.y < r || ball.y > W - r) {
      ball.y = ball.y < r ? r : W - r;
      ball.vy = -ball.vy * WALL_RESTITUTION;
    }
    if (ball.x < r || ball.x > L - r) {
      const goalLine = ball.x < L / 2 ? 0 : L;
      if (ball.y > mouth.min && ball.y < mouth.max) {
        bounce(ball, goalLine, mouth.min, r, POST_RESTITUTION);
        bounce(ball, goalLine, mouth.max, r, POST_RESTITUTION);
        if (ball.x < -r) return 'away';
        if (ball.x > L + r) return 'home';
      } else {
        ball.x = ball.x < r ? r : L - r;
        ball.vx = -ball.vx * WALL_RESTITUTION;
      }
    }

    for (const rod of profile.rods) {
      const i = rod.index;
      if (raised[i] || Math.abs(ball.x - rod.x) > hx + r) continue;
      const offset = previous[i]! + (shifts[i]! * n) / steps;
      const speed = Math.max(-MAX_ROD_SPEED, Math.min(MAX_ROD_SPEED, shifts[i]! / dt));
      for (const fy of rod.figures) {
        const y = fy + offset;
        if (Math.abs(ball.y - y) > hy + r) continue;
        const cx = Math.max(rod.x - hx, Math.min(ball.x, rod.x + hx));
        const cy = Math.max(y - hy, Math.min(ball.y, y + hy));
        if (cx === ball.x && cy === ball.y) {
          // A foot lowered exactly over a ball has no contact normal. Resolve the shortest exit.
          if (hx - Math.abs(ball.x - rod.x) < hy - Math.abs(ball.y - y)) {
            ball.x = rod.x + (ball.x < rod.x ? -hx : hx);
            bounce(ball, rod.x, ball.y, r + hx, FIGURE_RESTITUTION);
          } else {
            ball.y = y + (ball.y < y ? -hy : hy);
            bounce(ball, ball.x, y, r + hy, FIGURE_RESTITUTION, speed);
          }
        } else {
          bounce(ball, cx, cy, r, FIGURE_RESTITUTION, speed);
        }
      }
    }
  }

  // Corner ramps meet the wall beside the goal. Static friction must not cancel their
  // acceleration every frame, which would leave the ball stuck at ordinary display rates.
  const ramp =
    profile.rods[0]!.figures.length === 1 &&
    Math.min(ball.x, L - ball.x) + Math.min(ball.y, W - ball.y) < mouth.min;
  if (ramp) {
    const a = (RAMP_ACCELERATION * dt) / Math.SQRT2;
    ball.vx += ball.x < L / 2 ? a : -a;
    ball.vy += ball.y < W / 2 ? a : -a;
  }
  const decay = Math.pow(ROLLING_FRICTION, dt);
  ball.vx *= decay;
  ball.vy *= decay;
  if (!ramp && Math.hypot(ball.vx, ball.vy) < 30) ball.vx = ball.vy = 0;
  return null;
}

/** Reflect the velocity relative to the contact surface, then return to the table's frame. */
function bounce(
  ball: Ball,
  cx: number,
  cy: number,
  r: number,
  restitution: number,
  surfaceVy = 0,
): void {
  const dx = ball.x - cx,
    dy = ball.y - cy;
  const d = Math.hypot(dx, dy);
  if (d >= r || d === 0) return;
  const nx = dx / d,
    ny = dy / d;
  ball.x = cx + nx * r;
  ball.y = cy + ny * r;
  const vn = ball.vx * nx + (ball.vy - surfaceVy) * ny;
  if (vn < 0) {
    ball.vx -= (1 + restitution) * vn * nx;
    ball.vy -= (1 + restitution) * vn * ny;
  }
}
