import {signal, type WritableSignal} from '@angular/core';
import {rodEndPoints, type Calibration} from '../vision/calibration';
import type {Rgb} from '../vision/color';
import type {Point} from '../vision/geometry';
import {goalMouth, markingPath, type Rod, type TableProfile} from '../vision/table';
import type {Situation} from './situation';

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
}

/** Direction from the table centre to a player standing at rod `index`'s handles. */
const playerAzimuth = (profile: TableProfile, index: number) => {
  const rod = profile.rods[index]!;
  const side = rod.team === 'home' ? -1 : 1;
  const dx = rod.x - profile.length / 2;
  const dy = side * (profile.width / 2 + 600);
  return ((Math.atan2(-dy, -dx) * 180) / Math.PI + 360) % 360;
};

export const CAMERA_PRESETS: { label: string; view: (p: TableProfile) => CameraView }[] = [
  {label: 'Von oben', view: () => ({azimuth: 0, elevation: 90, zoom: 1})},
  {label: 'Hinter Heim-Tor', view: () => ({azimuth: 0, elevation: 50, zoom: 1})},
  {label: 'Hinter Gast-Tor', view: () => ({azimuth: 180, elevation: 50, zoom: 1})},
  {label: 'Heim Abwehr', view: (p) => ({azimuth: playerAzimuth(p, 0), elevation: 45, zoom: 1})},
  {label: 'Heim Sturm', view: (p) => ({azimuth: playerAzimuth(p, 5), elevation: 45, zoom: 1})},
  {label: 'Gast Abwehr', view: (p) => ({azimuth: playerAzimuth(p, 7), elevation: 45, zoom: 1})},
  {label: 'Gast Sturm', view: (p) => ({azimuth: playerAzimuth(p, 2), elevation: 45, zoom: 1})},
];

/** Calibration follows the camera only once it rests, so dragging stays smooth. */
const CALIBRATION_DELAY_MS = 250;

const CAMERA_DISTANCE = 1400;

/** Fixed picture sizes, so turning the camera never changes the format: 4:3 or square for upright phones. */
const CANVAS_SIZES = {wide: [960, 720], upright: [840, 840]} as const;
export type SimulatorFormat = keyof typeof CANVAS_SIZES;

/** Points on the circles that bound the fitted cylinder. */
const FIT_CIRCLE_POINTS = 72;

// Classic Leo colours: green cabinet, black goal fronts, green and black figures.
const HOME: Rgb = {r: 46, g: 160, b: 64};
const AWAY: Rgb = {r: 28, g: 28, b: 30};
export const SIMULATOR_TEAM_COLORS: Record<'home' | 'away', Rgb> = {home: HOME, away: AWAY};
const COLORS = {
  floor: '#151515',
  cabinetTop: 'rgb(24, 112, 62)',
  frontTop: 'rgb(36, 36, 36)',
  goal: '#050505',
  // Blue-green of the original Leonhart field (measured from a photo).
  field: 'rgb(58, 106, 88)',
  ramp: 'rgb(63, 112, 93)',
  line: 'rgb(235, 235, 235)',
  rod: 'rgb(165, 165, 170)',
  rodHighlight: 'rgb(215, 215, 220)',
  handle: 'rgb(25, 25, 25)',
};

/** Corner ramps start beside the goal and run at 45° to the side wall; they roll the ball out. */
const RAMP_ACCELERATION = 600;

const ROLLING_FRICTION = 0.45;
const WALL_RESTITUTION = 0.8;
const POST_RESTITUTION = 0.5;
const FIGURE_RESTITUTION = 0.6;
const MAX_THROW_SPEED = 25000;
/** Slower releases put the ball down where it is instead of throwing it (mm/s). */
const MIN_THROW_SPEED = 1000;
/** Only the pointer's movement this shortly before the release counts as a throw (ms). */
const THROW_WINDOW_MS = 80;
/** A rod moved less than this between press and release was clicked, not shifted (mm). */
const CLICK_SLOP = 4;
/** Clicks this close to a rod's axis hit the rod itself, anywhere along it (mm). */
const ROD_HIT = 12;
/** The ball appears a moment after start so the detector can learn an empty table first. */
const BALL_DELAY_MS = 400;
const RESPAWN_DELAY_MS = 1000;
/** Depth of the dark goal openings drawn into the flat end frame (mm). */
const GOAL_NOTCH = 60;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Box {
  min: Vec3;
  max: Vec3;
}

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface Drawable {
  depth: number;
  draw: () => void;
  /** Whether this object lies on the line of sight to the ball, i.e. must be drawn over it. */
  occludes: (ball: Vec3) => boolean;
}

type Drag =
  | { kind: 'ball'; samples: { p: Point; t: number }[] }
  /** `from`: where the rod was grabbed; until it is moved the gesture is a click. */
  | { kind: 'rod'; rod: number; grab: number; from: number; moved: boolean };

/**
 * A virtual Leonhart Pro Tournament rendered in 3D into a canvas. Its `captureStream()` feeds the
 * normal analysis pipeline, so the vision code can be tried without a table and from any
 * standpoint and tilt. Pointer input (normalised to the canvas) places and flicks the ball,
 * shifts rods, and a click on a rod turns it up or down.
 */
export class TableSimulator {
  readonly canvas = document.createElement('canvas');
  /** Exact calibration derived from the virtual camera, including the rod ends. */
  readonly calibration = signal<Calibration>({corners: []});
  /** Real release speed of the last flick (km/h), to compare with the measured value. */
  readonly lastThrowKmh = signal<number | null>(null);
  readonly goals = signal({home: 0, away: 0});
  readonly figuresMoving = signal(false);
  /** Per rod: turned up, so its figures lie flat and the ball rolls below them. */
  readonly raised: WritableSignal<boolean[]>;
  /** True while the camera is being moved; the calibration is updated when it stops. */
  readonly cameraMoving = signal(false);
  readonly view = signal<CameraView>({azimuth: 0, elevation: 90, zoom: 1});

  private readonly ctx: CanvasRenderingContext2D;
  private camera!: Camera;
  private calibrationTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly offsets: number[];
  private ball: Ball | null = null;
  private ballAt = 0;
  private drag: Drag | null = null;
  private frame = 0;
  private lastTime = 0;
  private startTime = 0;
  /** Cylinder around the whole table: its picture does not change when the camera turns. */
  private readonly fitPoints: Vec3[];

  constructor(
    private readonly profile: TableProfile,
    view: CameraView = {azimuth: 0, elevation: 90, zoom: 1},
    format: SimulatorFormat = 'wide',
  ) {
    this.ctx = this.canvas.getContext('2d')!;
    [this.canvas.width, this.canvas.height] = CANVAS_SIZES[format];
    this.offsets = profile.rods.map(() => 0);
    this.raised = signal(profile.rods.map(() => false));
    this.fitPoints = this.fitCylinder();
    this.setView(view, true);
  }

  /**
   * Moves the virtual camera. The picture follows at once; the calibration (and thus a restart
   * of the analysis) only when the camera has rested for a moment, unless `immediate`.
   */
  setView(view: CameraView, immediate = false): void {
    const normalized: CameraView = {
      azimuth: ((view.azimuth % 360) + 360) % 360,
      elevation: Math.min(90, Math.max(10, view.elevation)),
      zoom: Math.min(3, Math.max(1, view.zoom)),
    };
    this.view.set(normalized);
    const {length: L, width: W} = this.profile;
    const center = {x: L / 2, y: W / 2, z: 0};
    this.camera = new Camera(
      this.canvas.width,
      this.canvas.height,
      center,
      normalized,
      this.fitPoints,
    );

    if (this.calibrationTimer) {
      clearTimeout(this.calibrationTimer);
    }
    if (immediate) {
      this.updateCalibration();
      return;
    }
    this.cameraMoving.set(true);
    this.calibrationTimer = setTimeout(() => this.updateCalibration(), CALIBRATION_DELAY_MS);
  }

  private updateCalibration(): void {
    const {length: L, width: W, rodHeight} = this.profile;
    const {width, height} = this.canvas;
    const normalised = (p: Vec3) => {
      const q = this.camera.project(p);
      return {x: q.x / width, y: q.y / height};
    };
    this.calibration.set({
                           corners: rectangle(0, 0, L, W, 0).map(normalised),
                           rodEnds: rodEndPoints(this.profile).map((p) => normalised({...p, z: rodHeight})),
                           homeColor: HOME,
                           awayColor: AWAY,
                         });
    this.calibrationTimer = null;
    this.cameraMoving.set(false);
  }

  start(): void {
    this.startTime = performance.now();
    this.lastTime = this.startTime;
    this.ballAt = this.startTime + BALL_DELAY_MS;
    const loop = (now: number) => {
      this.step(Math.min(0.05, (now - this.lastTime) / 1000), now);
      this.lastTime = now;
      this.render();
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    if (this.calibrationTimer) {
      clearTimeout(this.calibrationTimer);
    }
  }

  /** Sets up a situation, e.g. taken from a photo: rods where they stood, the ball lying still. */
  setSituation(situation: Situation): void {
    this.figuresMoving.set(false);
    this.profile.rods.forEach((rod, i) => {
      const offset = situation.offsets[i] ?? 0;
      this.offsets[i] = Math.max(-rod.travel, Math.min(rod.travel, offset));
    });
    this.raised.set(this.profile.rods.map((_, i) => situation.raised[i] ?? false));
    const ball = situation.ball;
    this.ball = ball ? {...this.clampToField(ball), vx: 0, vy: 0} : null;
    this.ballAt = 0;
  }

  toggleRaised(index: number): void {
    this.raised.update((list) => list.map((up, i) => (i === index ? !up : up)));
  }

  resetBall(): void {
    this.ball = null;
    this.ballAt = performance.now();
  }

  /** @param p position normalised to the canvas (0..1) */
  pointerDown(p: Point): void {
    const atRods = this.unproject(p, this.profile.rodHeight);
    const rod = this.rodAt(atRods);
    if (rod !== null) {
      const grab = atRods.y - this.offsets[rod];
      this.drag = {kind: 'rod', rod, grab, from: atRods.y, moved: false};
      return;
    }
    this.ball = {...this.clampToField(this.unproject(p, this.ballRadius)), vx: 0, vy: 0};
    this.ballAt = 0;
    this.drag = {kind: 'ball', samples: [{p: this.ball, t: performance.now()}]};
  }

  pointerMove(p: Point): void {
    const drag = this.drag;
    if (!drag) {
      return;
    }
    if (drag.kind === 'rod') {
      const max = this.profile.rods[drag.rod].travel;
      const y = this.unproject(p, this.profile.rodHeight).y;
      if (!drag.moved && Math.abs(y - drag.from) < CLICK_SLOP) {
        return;
      }
      drag.moved = true;
      this.offsets[drag.rod] = Math.max(-max, Math.min(max, y - drag.grab));
      return;
    }
    const at = this.clampToField(this.unproject(p, this.ballRadius));
    this.ball = {...at, vx: 0, vy: 0};
    const now = performance.now();
    drag.samples.push({p: at, t: now});
    // Only the last moment of the gesture defines the throw.
    while (drag.samples.length > 2 && now - drag.samples[0].t > THROW_WINDOW_MS) {
      drag.samples.shift();
    }
  }

  /**
   * A click on a rod turns it up or down. A quick flick throws the ball; holding still or moving
   * it slowly before letting go puts it down.
   */
  pointerUp(): void {
    const drag = this.drag;
    this.drag = null;
    if (drag?.kind === 'rod' && !drag.moved) {
      this.toggleRaised(drag.rod);
    }
    if (drag?.kind !== 'ball' || !this.ball) {
      return;
    }
    const now = performance.now();
    const recent = drag.samples.filter((s) => now - s.t <= THROW_WINDOW_MS);
    if (recent.length < 2) {
      return;
    }
    const first = recent[0];
    const last = recent[recent.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (dt <= 0) {
      return;
    }
    let vx = (last.p.x - first.p.x) / dt;
    let vy = (last.p.y - first.p.y) / dt;
    const speed = Math.hypot(vx, vy);
    if (speed < MIN_THROW_SPEED) {
      return;
    }
    if (speed > MAX_THROW_SPEED) {
      vx *= MAX_THROW_SPEED / speed;
      vy *= MAX_THROW_SPEED / speed;
    }
    this.ball = {...this.ball, vx, vy};
    this.lastThrowKmh.set(Math.min(speed, MAX_THROW_SPEED) * 0.0036);
  }

  private get ballRadius(): number {
    return this.profile.ballDiameter / 2;
  }

  // ---------- physics ----------

  private step(dt: number, now: number): void {
    if (this.figuresMoving()) {
      const t = (now - this.startTime) / 1000;
      this.profile.rods.forEach((rod, i) => {
        if (this.drag?.kind === 'rod' && this.drag.rod === i) {
          return;
        }
        this.offsets[i] = rod.travel * 0.8 * Math.sin(t * (0.9 + 0.37 * i) + i * 1.7);
      });
    }

    if (!this.ball && this.ballAt > 0 && now >= this.ballAt) {
      this.ball = {x: this.profile.length / 2, y: this.profile.width / 2, vx: 0, vy: 0};
    }
    const ball = this.ball;
    if (!ball || this.drag?.kind === 'ball') {
      return;
    }

    this.rollOffRamps(ball, dt);
    // Sub-steps keep fast balls from tunnelling through figures and posts.
    const speed = Math.hypot(ball.vx, ball.vy);
    const steps = Math.min(60, Math.max(1, Math.ceil((speed * dt) / 5)));
    for (let i = 0; i < steps && this.ball; i++) {
      this.advance(ball, dt / steps, now);
    }
    const decay = Math.pow(ROLLING_FRICTION, dt);
    ball.vx *= decay;
    ball.vy *= decay;
    if (Math.hypot(ball.vx, ball.vy) < 30) {
      ball.vx = ball.vy = 0;
    }
  }

  /** The raised corners push the ball back towards the middle. */
  private rollOffRamps(ball: Ball, dt: number): void {
    const {length: L, width: W} = this.profile;
    const reach = goalMouth(this.profile).min;
    for (const [cx, cy] of [
      [0, 0],
      [L, 0],
      [L, W],
      [0, W],
    ]) {
      if (Math.abs(ball.x - cx) + Math.abs(ball.y - cy) >= reach) {
        continue;
      }
      const a = (RAMP_ACCELERATION * dt) / Math.SQRT2;
      ball.vx += cx === 0 ? a : -a;
      ball.vy += cy === 0 ? a : -a;
    }
  }

  private advance(ball: Ball, h: number, now: number): void {
    const {length: L, width: W} = this.profile;
    const r = this.ballRadius;
    ball.x += ball.vx * h;
    ball.y += ball.vy * h;

    if (ball.y < r || ball.y > W - r) {
      ball.y = ball.y < r ? r : W - r;
      ball.vy = -ball.vy * WALL_RESTITUTION;
    }

    const mouth = goalMouth(this.profile);
    if (ball.x < r || ball.x > L - r) {
      const goalLine = ball.x < L / 2 ? 0 : L;
      if (ball.y > mouth.min && ball.y < mouth.max) {
        // In front of the goal only the two posts are in the way: a ball grazing the inside of a
        // post is deflected into the goal.
        this.bounce(ball, goalLine, mouth.min, r, POST_RESTITUTION);
        this.bounce(ball, goalLine, mouth.max, r, POST_RESTITUTION);
        if (ball.x < -r || ball.x > L + r) {
          this.goals.update((g) =>
                              ball.x < 0 ? {...g, away: g.away + 1} : {...g, home: g.home + 1},
          );
          this.ball = null;
          this.ballAt = now + RESPAWN_DELAY_MS;
        }
        return;
      }
      ball.x = ball.x < r ? r : L - r;
      ball.vx = -ball.vx * WALL_RESTITUTION;
    }

    const {footWidth, footDepth} = this.profile.figure;
    const raised = this.raised();
    for (const [i, rod] of this.profile.rods.entries()) {
      if (raised[i] || Math.abs(ball.x - rod.x) > footDepth / 2 + r) {
        continue;
      }
      for (const fy of this.figures(rod, i)) {
        this.bounceOffBox(ball, rod.x, fy, footDepth / 2, footWidth / 2, r);
      }
    }
  }

  /** Circle against the rectangular foot of a figure. */
  private bounceOffBox(
    ball: Ball,
    fx: number,
    fy: number,
    hx: number,
    hy: number,
    r: number,
  ): void {
    const cx = Math.max(fx - hx, Math.min(ball.x, fx + hx));
    const cy = Math.max(fy - hy, Math.min(ball.y, fy + hy));
    this.bounce(ball, cx, cy, r, FIGURE_RESTITUTION);
  }

  /** Pushes the ball out of the contact point (cx, cy) and reflects its normal velocity. */
  private bounce(ball: Ball, cx: number, cy: number, r: number, restitution: number): void {
    const dx = ball.x - cx;
    const dy = ball.y - cy;
    const d = Math.hypot(dx, dy);
    if (d >= r || d === 0) {
      return;
    }
    const nx = dx / d;
    const ny = dy / d;
    ball.x = cx + nx * r;
    ball.y = cy + ny * r;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= (1 + restitution) * vn * nx;
      ball.vy -= (1 + restitution) * vn * ny;
    }
  }

  // ---------- rendering ----------

  private render(): void {
    this.ctx.fillStyle = COLORS.floor;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawCabinet();
    this.drawField();
    this.drawPlayers();
  }

  /**
   * The cabinet as a flat frame at field level: green sides, black ends with the goal openings as
   * dark notches. Raised walls would cover the field near them in a tilted view. The ball still
   * bounces off the walls.
   */
  private drawCabinet(): void {
    const {length: L, width: W} = this.profile;
    const mouth = goalMouth(this.profile);
    const {wallThickness: t, goalBoxDepth: box} = this.profile.cabinet;
    this.fillPolygon(rectangle(-box, -t, L + box, 0, 0), COLORS.cabinetTop);
    this.fillPolygon(rectangle(-box, W, L + box, W + t, 0), COLORS.cabinetTop);
    this.fillPolygon(rectangle(-box, 0, 0, W, 0), COLORS.frontTop);
    this.fillPolygon(rectangle(L, 0, L + box, W, 0), COLORS.frontTop);
    this.fillPolygon(rectangle(-GOAL_NOTCH, mouth.min, 0, mouth.max, 0), COLORS.goal);
    this.fillPolygon(rectangle(L, mouth.min, L + GOAL_NOTCH, mouth.max, 0), COLORS.goal);
  }

  private drawField(): void {
    const {length: L, width: W} = this.profile;
    const reach = goalMouth(this.profile).min;
    this.fillPolygon(rectangle(0, 0, L, W, 0), COLORS.field);

    for (const [cx, cy] of [
      [0, 0],
      [L, 0],
      [L, W],
      [0, W],
    ]) {
      // Raised corners are not printed, they only catch a little more light.
      this.fillPolygon(
        [
          {x: cx, y: cy, z: 0},
          {x: cx === 0 ? reach : L - reach, y: cy, z: 0},
          {x: cx, y: cy === 0 ? reach : W - reach, z: 0},
        ],
        COLORS.ramp,
      );
    }

    // Original Leonhart markings. Being static, they end up in the detector's background model.
    for (const marking of this.profile.markings) {
      const points = markingPath(marking).map((p) => ({...p, z: 0}));
      if (marking.kind === 'dot') {
        this.fillPolygon(points, COLORS.line);
      }
      else {
        this.strokePath(points, COLORS.line, this.profile.markingWidth, marking.kind === 'circle');
      }
    }
  }

  /** Ball, rods and figures in painter's order, with an explicit occlusion test for the ball. */
  private drawPlayers(): void {
    const {profile} = this;
    const items: Drawable[] = [];
    for (const [i, rod] of profile.rods.entries()) {
      items.push({
                   depth: this.camera.depth({x: rod.x, y: profile.width / 2, z: profile.rodHeight}),
                   draw: () => this.drawRod(rod, i),
                   occludes: (ball) => this.rodOccludes(rod, ball),
                 });
      const facing = rod.team === 'home' ? 1 : -1;
      const raised = this.raised()[i]!;
      for (const fy of this.figures(rod, i)) {
        const parts = this.figureParts(rod.x, fy, raised ? facing : 0);
        const bounds: Box = {
          min: {
            x: Math.min(...parts.map((b) => b.min.x)),
            y: Math.min(...parts.map((b) => b.min.y)),
            z: Math.min(...parts.map((b) => b.min.z)),
          },
          max: {
            x: Math.max(...parts.map((b) => b.max.x)),
            y: Math.max(...parts.map((b) => b.max.y)),
            z: Math.max(...parts.map((b) => b.max.z)),
          },
        };
        // Anchored at the shoulders, which sit above the rod and cover it.
        items.push({
                     depth: this.camera.depth({x: rod.x, y: fy, z: profile.rodHeight + 18}),
                     draw: () => this.drawFigure(parts, rod.team === 'home' ? HOME : AWAY, facing),
                     occludes: (ball) => this.camera.hides(ball, bounds.min, bounds.max, this.ballRadius),
                   });
      }
    }
    items.sort((a, b) => b.depth - a.depth);

    const ball = this.ball ? {x: this.ball.x, y: this.ball.y, z: this.ballRadius} : null;
    let ballDrawn = ball === null;
    for (const item of items) {
      if (ball && !ballDrawn && item.occludes(ball)) {
        this.drawBall(ball);
        ballDrawn = true;
      }
      item.draw();
    }
    if (ball && !ballDrawn) {
      this.drawBall(ball);
    }
  }

  /**
   * Leo Pro figure as foot, legs, chest and head around the pivot on the rod axis. A raised figure
   * (`raisedFacing` ±1, the direction its team plays) is turned a quarter round the rod: it lies
   * flat at rod height, foot back and head forward.
   */
  private figureParts(x: number, y: number, raisedFacing: -1 | 0 | 1 = 0): Box[] {
    const {rodHeight: p, figure} = this.profile;
    const box = (width: number, depth: number, z0: number, z1: number): Box => {
      if (raisedFacing === 0) {
        return {
          min: {x: x - depth / 2, y: y - width / 2, z: p + z0},
          max: {x: x + depth / 2, y: y + width / 2, z: p + z1},
        };
      }
      const [a, b] = [x + raisedFacing * z0, x + raisedFacing * z1];
      return {
        min: {x: Math.min(a, b), y: y - width / 2, z: p - depth / 2},
        max: {x: Math.max(a, b), y: y + width / 2, z: p + depth / 2},
      };
    };
    return [
      box(figure.footWidth, figure.footDepth, -figure.pivotToFoot, -figure.pivotToFoot + 14),
      box(figure.footWidth, 16, -figure.pivotToFoot + 14, -22),
      box(figure.chestWidth, 22, -22, 18),
      box(22, 22, 18, figure.headAbovePivot),
    ];
  }

  /** `facing`: +1 when the figure looks towards +x (home), -1 towards -x (away). */
  private drawFigure(parts: Box[], color: Rgb, facing: 1 | -1): void {
    const sorted = [...parts].sort(
      (a, b) =>
        this.camera.depth(centroid([b.min, b.max])) - this.camera.depth(centroid([a.min, a.max])),
    );
    for (const part of sorted) {
      this.drawBox(part, color, facing);
    }
  }

  private drawBall(center: Vec3): void {
    const p = this.camera.project(center);
    const radius = this.ballRadius * this.camera.scaleAt(center);
    const gradient = this.ctx.createRadialGradient(
      p.x - radius * 0.3,
      p.y - radius * 0.3,
      radius * 0.1,
      p.x,
      p.y,
      radius,
    );
    gradient.addColorStop(0, 'rgb(252, 252, 250)');
    gradient.addColorStop(1, 'rgb(222, 222, 216)');
    this.ctx.fillStyle = gradient;
    this.ctx.beginPath();
    this.ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    this.ctx.fill();
  }

  /**
   * Vertical cylinder around the cabinet that also holds the resting rods when seen across the
   * table. Handles of pulled-out rods may leave the picture in diagonal views.
   */
  private fitCylinder(): Vec3[] {
    const {length: L, width: W} = this.profile;
    const {wallThickness, goalBoxDepth, wallHeight} = this.profile.cabinet;
    const radius = Math.max(
      ...rectangle(-goalBoxDepth, -wallThickness, L + goalBoxDepth, W + wallThickness, 0).map((p) =>
                                                                                                Math.hypot(p.x - L / 2, p.y - W / 2),
      ),
      ...this.profile.rods.flatMap((rod, i) =>
                                     this.rodEnds(rod, i).map((p) => Math.abs(p.y - W / 2)),
      ),
    );
    return [0, wallHeight].flatMap((z) =>
                                     Array.from({length: FIT_CIRCLE_POINTS}, (_, i) => {
                                       const angle = (2 * Math.PI * i) / FIT_CIRCLE_POINTS;
                                       return {
                                         x: L / 2 + radius * Math.cos(angle),
                                         y: W / 2 + radius * Math.sin(angle),
                                         z,
                                       };
                                     }),
    );
  }

  /**
   * The rod slides with its figures. Home players hold their handles on the y < 0 side, away
   * players on the opposite side; the other end sticks out behind the far wall.
   */
  private rodEnds(rod: Rod, index: number): [Vec3, Vec3] {
    const {width: W, rodHeight, cabinet} = this.profile;
    // A team shoots towards the goal on its right, so home players stand on the y < 0 side.
    const towardsHandle = rod.team === 'home' ? -1 : 1;
    const far =
      W / 2 -
      towardsHandle * (W / 2 + cabinet.wallThickness + rod.travel + cabinet.farEndOverhang) +
      this.offsets[index];
    const handle = far + towardsHandle * rod.length;
    return [
      {x: rod.x, y: far, z: rodHeight},
      {x: rod.x, y: handle, z: rodHeight},
    ];
  }

  private drawRod(rod: Rod, index: number): void {
    const [far, handle] = this.rodEnds(rod, index);
    const {rodDiameter} = this.profile;
    this.thickLine(far, handle, rodDiameter, COLORS.rod);
    this.thickLine(far, handle, rodDiameter * 0.25, COLORS.rodHighlight);
    const direction = Math.sign(handle.y - far.y);
    this.thickLine(
      {...handle, y: handle.y - direction * this.profile.cabinet.handleLength},
      handle,
      rodDiameter * 2,
      COLORS.handle,
    );
  }

  private drawBox(box: Box, color: Rgb, facing: 1 | -1 = 1): void {
    const {min, max} = box;
    const v = (x: number, y: number, z: number) => ({x, y, z});
    const faces: { quad: Vec3[]; normal: Vec3; shade: number }[] = [
      {
        quad: [
          v(min.x, min.y, max.z),
          v(max.x, min.y, max.z),
          v(max.x, max.y, max.z),
          v(min.x, max.y, max.z),
        ],
        normal: {x: 0, y: 0, z: 1},
        shade: 1,
      },
      {
        quad: [
          v(min.x, min.y, min.z),
          v(min.x, max.y, min.z),
          v(min.x, max.y, max.z),
          v(min.x, min.y, max.z),
        ],
        normal: {x: -1, y: 0, z: 0},
        shade: 0.85,
      },
      {
        quad: [
          v(max.x, min.y, min.z),
          v(max.x, max.y, min.z),
          v(max.x, max.y, max.z),
          v(max.x, min.y, max.z),
        ],
        normal: {x: 1, y: 0, z: 0},
        shade: 0.85,
      },
      {
        quad: [
          v(min.x, min.y, min.z),
          v(max.x, min.y, min.z),
          v(max.x, min.y, max.z),
          v(min.x, min.y, max.z),
        ],
        normal: {x: 0, y: -1, z: 0},
        shade: 0.75,
      },
      {
        quad: [
          v(min.x, max.y, min.z),
          v(max.x, max.y, min.z),
          v(max.x, max.y, max.z),
          v(min.x, max.y, max.z),
        ],
        normal: {x: 0, y: 1, z: 0},
        shade: 0.75,
      },
    ];
    const {r, g, b} = color;
    for (const face of faces) {
      if (!this.camera.faces(face.quad[0], face.normal)) {
        continue;
      }
      // The front (towards the opponent goal) is lit, so the viewing direction is visible.
      const shade = face.normal.x === facing ? 1.15 : face.shade;
      // Black figures get a little lift so their edges stay visible.
      const lift = r + g + b < 120 ? 18 * shade + (face.normal.x === facing ? 25 : 0) : 0;
      this.fillPolygon(
        face.quad,
        `rgb(${Math.min(255, r * shade + lift)}, ${Math.min(255, g * shade + lift)}, ${Math.min(255, b * shade + lift)})`,
      );
    }
  }

  private fillPolygon(points: Vec3[], color: string): void {
    const {ctx} = this;
    ctx.fillStyle = color;
    this.path(points);
    ctx.closePath();
    ctx.fill();
  }

  private strokePath(points: Vec3[], color: string, widthMm: number, closed = false): void {
    const {ctx} = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, widthMm * this.camera.scaleAt(centroid(points)));
    this.path(points);
    if (closed) {
      ctx.closePath();
    }
    ctx.stroke();
  }

  private path(points: Vec3[]): void {
    const {ctx} = this;
    ctx.beginPath();
    points
      .map((p) => this.camera.project(p))
      .forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  }

  /** A cylinder as seen by the camera: a quad whose width follows the perspective. */
  private thickLine(a: Vec3, b: Vec3, diameterMm: number, color: string): void {
    const pa = this.camera.project(a);
    const pb = this.camera.project(b);
    const length = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    if (length === 0) {
      return;
    }
    const nx = -(pb.y - pa.y) / length;
    const ny = (pb.x - pa.x) / length;
    const wa = (diameterMm / 2) * this.camera.scaleAt(a);
    const wb = (diameterMm / 2) * this.camera.scaleAt(b);
    const {ctx} = this;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pa.x + nx * wa, pa.y + ny * wa);
    ctx.lineTo(pb.x + nx * wb, pb.y + ny * wb);
    ctx.lineTo(pb.x - nx * wb, pb.y - ny * wb);
    ctx.lineTo(pa.x - nx * wa, pa.y - ny * wa);
    ctx.closePath();
    ctx.fill();
  }

  /** Whether the rod passes closer than rod + ball radius to the line of sight to the ball. */
  private rodOccludes(rod: Rod, ball: Vec3): boolean {
    const eye = this.camera.position;
    const {rodHeight, rodDiameter} = this.profile;
    // The rod runs along y, so the test reduces to the x/z plane.
    const dx = ball.x - eye.x;
    const dz = ball.z - eye.z;
    const t = ((rod.x - eye.x) * dx + (rodHeight - eye.z) * dz) / (dx * dx + dz * dz);
    if (t <= 0 || t >= 1) {
      return false;
    }
    const distance = Math.hypot(eye.x + t * dx - rod.x, eye.z + t * dz - rodHeight);
    return distance < rodDiameter / 2 + this.ballRadius;
  }

  // ---------- helpers ----------

  private figures(rod: Rod, index: number): number[] {
    return rod.figures.map((y) => y + this.offsets[index]);
  }

  /** Rod under a point at rod height: on one of its figures, or on the rod itself. */
  private rodAt(p: Point): number | null {
    const raised = this.raised();
    const {pivotToFoot, headAbovePivot} = this.profile.figure;
    for (const [i, rod] of this.profile.rods.entries()) {
      // Along the direction the team plays; a raised figure lies flat, foot back, head forward.
      const dx = (p.x - rod.x) * (rod.team === 'home' ? 1 : -1);
      const onFigure = raised[i] ? dx >= -pivotToFoot && dx <= headAbovePivot : Math.abs(dx) <= 25;
      if (onFigure && this.figures(rod, i).some((fy) => Math.abs(p.y - fy) < 30)) {
        return i;
      }
      if (Math.abs(dx) <= ROD_HIT && p.y >= 0 && p.y <= this.profile.width) {
        return i;
      }
    }
    return null;
  }

  private clampToField(p: Point): Point {
    const r = this.ballRadius;
    return {
      x: Math.max(r, Math.min(this.profile.length - r, p.x)),
      y: Math.max(r, Math.min(this.profile.width - r, p.y)),
    };
  }

  /** Table point at height `z` under a canvas position normalised to 0..1. */
  private unproject(normalized: Point, z: number): Point {
    return this.camera.unproject(
      normalized.x * this.canvas.width,
      normalized.y * this.canvas.height,
      z,
    );
  }
}

/**
 * Pinhole camera orbiting the table centre, fitted so the given points fill the canvas (times
 * the zoom).
 */
class Camera {
  readonly position: Vec3;
  private readonly forward: Vec3;
  private readonly right: Vec3;
  private readonly up: Vec3;
  private readonly focal: number;
  private readonly cx: number;
  private readonly cy: number;

  constructor(width: number, height: number, target: Vec3, view: CameraView, fit: Vec3[]) {
    const e = (view.elevation * Math.PI) / 180;
    const a = (view.azimuth * Math.PI) / 180;
    const ground = {x: -Math.cos(a), y: -Math.sin(a), z: 0};
    this.position = {
      x: target.x + CAMERA_DISTANCE * Math.cos(e) * ground.x,
      y: target.y + CAMERA_DISTANCE * Math.cos(e) * ground.y,
      z: target.z + CAMERA_DISTANCE * Math.sin(e),
    };
    this.forward = normalize(sub(target, this.position));
    // Looking straight down there is no world "up": keep "away from the standpoint" at the top.
    const hint =
      Math.abs(this.forward.z) > 0.999
      ? {x: -ground.x, y: -ground.y, z: 0}
      : {x: 0, y: 0, z: 1};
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

  /** Whether a surface through `point` with outward `normal` is turned towards the camera. */
  faces(point: Vec3, normal: Vec3): boolean {
    return dot(normal, sub(this.position, point)) > 0;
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

function rectangle(x0: number, y0: number, x1: number, y1: number, z: number): Vec3[] {
  return [
    {x: x0, y: y0, z},
    {x: x1, y: y0, z},
    {x: x1, y: y1, z},
    {x: x0, y: y1, z},
  ];
}

function centroid(points: Vec3[]): Vec3 {
  const n = points.length;
  return {
    x: points.reduce((s, p) => s + p.x, 0) / n,
    y: points.reduce((s, p) => s + p.y, 0) / n,
    z: points.reduce((s, p) => s + p.z, 0) / n,
  };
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
