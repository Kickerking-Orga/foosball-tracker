import type {Point} from '../vision/geometry';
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

/**
 * Advances one frame in table millimetres. Returns the scoring team after a full line crossing.
 * Turns are quarter-turns as in `tilt`: positive with the foot towards the home goal.
 */
export function stepBall(
  profile: TableProfile,
  ball: Ball,
  dt: number,
  previous: readonly number[],
  offsets: readonly number[],
  turns: readonly number[],
  previousTurns = turns,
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
  const travel = Math.max(
    ...shifts.map((shift, i) =>
      Math.hypot(shift, ((turns[i]! - previousTurns[i]!) * Math.PI * figure.pivotToFoot) / 2),
    ),
    0,
  );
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
      const spin = turns[i]! - previousTurns[i]!;
      const angle = ((previousTurns[i]! + (spin * n) / steps) * Math.PI) / 2;
      const sin = Math.sin(angle),
        cos = Math.cos(angle);
      // The lowest edge of the foot decides whether and how far the ball fits below it.
      const height = profile.rodHeight - figure.pivotToFoot * cos - hx * Math.abs(sin);
      if (height >= 2 * r) continue;
      const reach = height > r ? Math.sqrt(r * r - (height - r) ** 2) : r;
      const x = rod.x - figure.pivotToFoot * sin;
      if (Math.abs(ball.x - x) > hx + reach) continue;
      const offset = previous[i]! + (shifts[i]! * n) / steps;
      const speed = {
        x: limit(((-spin * Math.PI) / 2 / dt) * figure.pivotToFoot * cos, MAX_ROD_SPEED),
        y: limit(shifts[i]! / dt, MAX_ROD_SPEED),
      };
      for (const fy of rod.figures) {
        const y = fy + offset;
        if (Math.abs(ball.y - y) > hy + reach) continue;
        const cx = Math.max(x - hx, Math.min(ball.x, x + hx));
        const cy = Math.max(y - hy, Math.min(ball.y, y + hy));
        if (cx === ball.x && cy === ball.y) {
          // A foot lowered exactly over a ball has no contact normal. Resolve the shortest exit.
          if (hx - Math.abs(ball.x - x) < hy - Math.abs(ball.y - y)) {
            ball.x = x + (ball.x < x ? -hx : hx);
            bounce(ball, x, ball.y, reach + hx, FIGURE_RESTITUTION, speed);
          } else {
            ball.y = y + (ball.y < y ? -hy : hy);
            bounce(ball, ball.x, y, reach + hy, FIGURE_RESTITUTION, speed);
          }
        } else {
          bounce(ball, cx, cy, reach, FIGURE_RESTITUTION, speed);
        }
        // Between the foot and the cabinet the ball has no room: it slips out along the wall.
        const push = Math.hypot(speed.x, speed.y);
        if (ball.y < r || ball.y > W - r) {
          const side = exitSide(ball.x, x, hx + reach, r, L - r);
          ball.y = ball.y < r ? r : W - r;
          ball.x = x + side * (hx + reach);
          ball.vx = side * Math.max(Math.abs(ball.vx), push);
          ball.vy = 0;
        }
        if ((ball.x < r || ball.x > L - r) && (ball.y <= mouth.min || ball.y >= mouth.max)) {
          const side = exitSide(ball.y, y, hy + reach, r, W - r);
          ball.x = ball.x < r ? r : L - r;
          ball.y = y + side * (hy + reach);
          ball.vx = 0;
          ball.vy = side * Math.max(Math.abs(ball.vy), push);
        }
      }
    }
  }

  // Static friction must not cancel the acceleration on a corner ramp every frame, which would
  // leave the ball stuck at ordinary display rates.
  const ramp =
    Math.min(ball.x, L - ball.x) + Math.min(ball.y, W - ball.y) < (profile.cabinet.cornerRamp ?? 0);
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

/** The side of the foot on which the ball gets out: its own one, unless a second wall is there. */
function exitSide(ball: number, foot: number, reach: number, min: number, max: number): number {
  const side = ball < foot ? -1 : 1;
  const exit = foot + side * reach;
  return exit < min || exit > max ? -side : side;
}

function limit(value: number, max: number): number {
  return Math.max(-max, Math.min(max, value));
}

/** Reflect the velocity relative to the contact surface, then return to the table's frame. */
function bounce(
  ball: Ball,
  cx: number,
  cy: number,
  r: number,
  restitution: number,
  surface: Point = {x: 0, y: 0},
): void {
  const dx = ball.x - cx,
    dy = ball.y - cy;
  const d = Math.hypot(dx, dy);
  if (d >= r || d === 0) return;
  const nx = dx / d,
    ny = dy / d;
  ball.x = cx + nx * r;
  ball.y = cy + ny * r;
  const vn = (ball.vx - surface.x) * nx + (ball.vy - surface.y) * ny;
  if (vn < 0) {
    ball.vx -= (1 + restitution) * vn * nx;
    ball.vy -= (1 + restitution) * vn * ny;
  }
}
