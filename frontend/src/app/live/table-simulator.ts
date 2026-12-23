import {signal, untracked, type WritableSignal} from '@angular/core';
import {rodEndPoints, type Calibration} from '../vision/calibration';
import type {Rgb} from '../vision/color';
import type {Point} from '../vision/geometry';
import type {Rod, TableProfile} from '../vision/table';
import {contactPoint} from '../vision/pigment-pin';
import type {FrameResult} from '../vision/frame-analyzer';
import {situationFrom, type Situation} from './situation';
import {
  Camera,
  OVERVIEW,
  cabinetBounds,
  rectangle,
  shaft,
  tilt,
  figureBounds,
  type CameraView,
  type Vec3,
} from './simulator-camera';
import {TableRenderer, DEFAULT_APPEARANCE, type TableAppearance} from './table-renderer';
import {TABLE_STYLES, type TableStyle} from './table-styles';
export {DEFAULT_APPEARANCE, type TableAppearance} from './table-renderer';
import {stepBall, type Ball} from './simulator-physics';
export type {CameraView} from './simulator-camera';

/** Direction from the table centre to a player standing at rod `index`'s handles. */
const playerAzimuth = (profile: TableProfile, index: number) => {
  const rod = profile.rods[index]!;
  const side = rod.team === 'home' ? -1 : 1;
  const dx = rod.x - profile.length / 2;
  const dy = side * (profile.width / 2 + 600);
  return ((Math.atan2(-dy, -dx) * 180) / Math.PI + 360) % 360;
};

export const CAMERA_PRESETS: {label: string; view: (p: TableProfile) => CameraView}[] = [
  {label: 'Übersicht', view: () => OVERVIEW},
  {label: 'Von oben', view: () => ({azimuth: 90, elevation: 90, zoom: 1})},
  {label: 'Hinter Heim-Tor', view: () => ({azimuth: 0, elevation: 65, zoom: 1})},
  {label: 'Hinter Gast-Tor', view: () => ({azimuth: 180, elevation: 65, zoom: 1})},
  {label: 'Heim Abwehr', view: (p) => ({azimuth: playerAzimuth(p, 0), elevation: 45, zoom: 1})},
  {label: 'Heim Sturm', view: (p) => ({azimuth: playerAzimuth(p, 5), elevation: 45, zoom: 1})},
  {label: 'Gast Abwehr', view: (p) => ({azimuth: playerAzimuth(p, 7), elevation: 45, zoom: 1})},
  {label: 'Gast Sturm', view: (p) => ({azimuth: playerAzimuth(p, 2), elevation: 45, zoom: 1})},
];

/** Calibration follows the camera only once it rests, so dragging stays smooth. */
const CALIBRATION_DELAY_MS = 250;

/** Fixed picture sizes, so turning the camera never changes the format: including a 16:9 video mirror. */
const CANVAS_SIZES = {wide: [960, 720], upright: [840, 840], landscape: [1280, 720]} as const;
export type SimulatorFormat = keyof typeof CANVAS_SIZES;

// Simulator palettes are used both by the renderer and by its synthetic camera calibration.
export const SIMULATOR_TEAM_COLORS = {
  home: {r: 151, g: 204, b: 55},
  away: {r: 28, g: 28, b: 30},
};
const GARLANDO = {
  home: {r: 25, g: 76, b: 177},
  away: {r: 199, g: 37, b: 45},
  ball: {r: 242, g: 207, b: 60},
};
const TORNADO = {
  home: SIMULATOR_TEAM_COLORS.away,
  away: {r: 243, g: 177, b: 18},
  ball: {r: 224, g: 117, b: 84},
};

export function simulatorColors(style: TableStyle): {home: Rgb; away: Rgb; ball?: Rgb} {
  if (style === 'garlando') return GARLANDO;
  if (style === 'tornado') return TORNADO;
  return SIMULATOR_TEAM_COLORS;
}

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
/** Time a rod takes for a quarter-turn, like a controlled flick of the wrist (s). */
const TURN_SECONDS = 0.08;

type Drag =
  | {kind: 'ball'; samples: {p: Point; t: number}[]}
  /** `from`: where the rod was grabbed; until it is moved the gesture is a click. */
  | {kind: 'rod'; rod: number; grab: number; from: number; moved: boolean};

/**
 * A virtual table rendered in 3D into a canvas. Its `captureStream()` feeds the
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
  readonly appearance = signal<TableAppearance>(DEFAULT_APPEARANCE);
  /** Per rod: turned up, so its figures lie flat and the ball rolls below them. */
  readonly raised: WritableSignal<boolean[]>;
  /** True while the camera is being moved; the calibration is updated when it stops. */
  readonly cameraMoving = signal(false);
  readonly view = signal<CameraView>({azimuth: 0, elevation: 90, zoom: 1});

  private readonly renderer: TableRenderer;
  private camera!: Camera;
  private calibrationTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly offsets: number[];
  private previousOffsets: number[];
  private raisedForward: boolean[] = [];
  /** Current angle of each rod in quarter-turns, on its way to the standing or raised position. */
  private turns: number[];
  private holding?: {rod: number; tilt: number};
  /** Angles taken over from a picture, each until its rod is turned by hand. */
  private poses: number[] = [];
  private ball: Ball | null = null;
  private ballAt = 0;
  private drag: Drag | null = null;
  private frame = 0;
  private lastTime = 0;
  private startTime = 0;
  private readonly fitPoints: Vec3[];

  constructor(
    private readonly profile: TableProfile,
    view: CameraView = {azimuth: 0, elevation: 90, zoom: 1},
    format: SimulatorFormat = 'wide',
  ) {
    [this.canvas.width, this.canvas.height] = CANVAS_SIZES[format];
    this.offsets = profile.rods.map(() => 0);
    this.previousOffsets = this.offsets.slice();
    this.raised = signal(profile.rods.map(() => false));
    this.turns = profile.rods.map(() => 0);
    this.fitPoints = cabinetBounds(profile);
    this.renderer = new TableRenderer(profile, this.canvas);
    this.setView(view, true);
  }

  /** The simulator and the 3D comparison also follow camera changes made by dragging. */
  matchingPreset(presets = CAMERA_PRESETS) {
    const current = this.view();
    return presets.find((preset) => {
      const view = preset.view(this.profile);
      return (
        Math.abs(view.azimuth - current.azimuth) < 0.001 &&
        view.elevation === current.elevation &&
        view.zoom === current.zoom
      );
    });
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
      distance: view.distance,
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
    const colors = simulatorColors(this.appearance().style);
    const {width, height} = this.canvas;
    const normalised = (p: Vec3) => {
      const q = this.camera.project(p);
      return {x: q.x / width, y: q.y / height};
    };
    this.calibration.set({
      corners: rectangle(0, 0, L, W, 0).map(normalised),
      rodEnds: rodEndPoints(this.profile).map((p) => normalised({...p, z: rodHeight})),
      homeColor: colors.home,
      awayColor: colors.away,
      ballColor: colors.ball,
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

  /** Material changes preserve the measured geometry, camera and the current game. */
  setAppearance(patch: Partial<TableAppearance>): void {
    const current = untracked(this.appearance);
    const next = {
      ...(patch.style && patch.style !== current.style ? TABLE_STYLES[patch.style] : current),
      ...patch,
    };
    this.appearance.set(next);
    this.renderer.setAppearance(next);
    if (simulatorColors(next.style) !== simulatorColors(current.style)) {
      untracked(() => {
        if (!this.cameraMoving()) this.updateCalibration();
      });
    }
  }

  stop(): void {
    this.renderer.dispose();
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
    this.previousOffsets = this.offsets.slice();
    this.raisedForward = situation.raisedForward?.slice() ?? [];
    this.raised.set(this.profile.rods.map((_, i) => situation.raised[i] ?? false));
    const ball = this.contactBall(situation);
    const rod = situation.heldRod;
    this.holding =
      ball && rod !== undefined && situation.tilts?.[rod] !== undefined
        ? {rod, tilt: situation.tilts[rod]!}
        : undefined;
    this.poses = situation.tilts?.slice() ?? [];
    this.turns = this.profile.rods.map((rod) => this.targetTurn(rod));
    this.ball = ball ? {...this.clampToField(ball), vx: 0, vy: 0} : null;
    this.ballAt = 0;
  }

  /** Render just the measured situation, with no physics, ball respawn or animation loop. */
  renderLive(result: FrameResult, calibration: Calibration): void {
    this.renderSituation(situationFrom(result, this.profile, 'live'), calibration);
  }

  /** Render a supplied pose without advancing the simulation or altering the next frame. */
  renderSituation(situation: Situation, calibration: Calibration): void {
    const colors = simulatorColors(this.appearance().style);
    this.renderer.draw(
      this.camera,
      {...situation, ball: this.contactBall(situation)},
      {
        home: calibration.homeColor ?? colors.home,
        away: calibration.awayColor ?? colors.away,
      },
      calibration.ballColor,
    );
  }

  private contactBall({ball, heldRod}: Situation): Point | null {
    return ball && heldRod !== undefined ? contactPoint(this.profile, ball, heldRod) : ball;
  }

  toggleRaised(index: number): void {
    if (this.holding?.rod === index) this.holding = undefined;
    delete this.poses[index];
    this.raised.update((list) => list.map((up, i) => (i === index ? !up : up)));
  }

  resetBall(): void {
    this.holding = undefined;
    this.ball = null;
    this.ballAt = performance.now();
  }

  /** @param p position normalised to the canvas (0..1) */
  pointerDown(p: Point): void {
    const atRods = this.unproject(p, this.profile.rodHeight);
    const field = this.unproject(p, 0);
    const rod = this.rodAt(atRods, field);
    if (rod !== null) {
      const grab = atRods.y - this.offsets[rod];
      this.drag = {kind: 'rod', rod, grab, from: atRods.y, moved: false};
      return;
    }
    this.holding = undefined;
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
      const target = Math.max(-max, Math.min(max, y - drag.grab));
      if (this.holding?.rod === drag.rod && this.ball) {
        this.ball.y = this.clampToField({
          x: this.ball.x,
          y: this.ball.y + target - this.offsets[drag.rod]!,
        }).y;
      }
      this.offsets[drag.rod] = target;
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
      this.holding = undefined;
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
    const previous = this.previousOffsets;
    this.previousOffsets = this.offsets.slice();
    const previousTurns = this.turns;
    this.turns = this.profile.rods.map((rod, i) => {
      const left = this.targetTurn(rod) - previousTurns[i]!;
      return previousTurns[i]! + Math.sign(left) * Math.min(Math.abs(left), dt / TURN_SECONDS);
    });
    if (!this.ball || this.drag?.kind === 'ball' || this.holding) return;
    const scoring = stepBall(
      this.profile,
      this.ball,
      dt,
      previous,
      this.offsets,
      this.turns,
      previousTurns,
    );
    if (scoring) {
      this.goals.update((scores) => ({...scores, [scoring]: scores[scoring] + 1}));
      this.ball = null;
      this.ballAt = now + RESPAWN_DELAY_MS;
    }
  }

  // ---------- rendering ----------

  private render(): void {
    const colors = simulatorColors(this.appearance().style);
    this.renderer.draw(
      this.camera,
      {
        offsets: this.offsets,
        raised: this.raised(),
        raisedForward: this.raisedForward,
        tilts: this.turns,
        ball: this.ball,
      },
      colors,
      colors.ball,
      this.goals(),
    );
  }

  // ---------- helpers ----------

  private targetTurn(rod: Rod): number {
    const i = rod.index;
    return this.holding?.rod === i
      ? this.holding.tilt
      : (this.poses[i] ?? tilt(rod, this.raised()[i]!, this.raisedForward[i]));
  }

  private figures(rod: Rod, index: number): number[] {
    return rod.figures.map((y) => y + this.offsets[index]);
  }

  /** Hit test in 3D so even the head and foot are draggable from an oblique angle. */
  private rodAt(p: Point, field: Point): number | null {
    const target = {...field, z: 0};
    let closest: Rod | undefined;
    for (const [i, rod] of this.profile.rods.entries()) {
      const lean = this.turns[i]!;
      const onFigure = this.figures(rod, i).some((y) =>
        this.camera.hides(target, ...figureBounds(this.profile, rod, y, lean), 6),
      );
      const [far, handle] = shaft(this.profile, rod, this.offsets[i]!);
      const onGrip = Math.abs(p.y - handle.y) <= this.profile.cabinet.handleLength;
      const onRod =
        Math.abs(p.x - rod.x) <= (onGrip ? this.profile.rodDiameter : ROD_HIT) &&
        p.y >= Math.min(far.y, handle.y) &&
        p.y <= Math.max(far.y, handle.y);
      if (
        (onRod || onFigure) &&
        (!closest ||
          Math.abs(rod.x - this.camera.position.x) < Math.abs(closest.x - this.camera.position.x))
      ) {
        closest = rod;
      }
    }
    return closest?.index ?? null;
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
