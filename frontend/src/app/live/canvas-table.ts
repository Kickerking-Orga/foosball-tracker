import {toCss, type Rgb} from '../vision/color';
import {convexHull, type Point} from '../vision/geometry';
import {goalMouth, markingPath, type Rod, type TableProfile, type Team} from '../vision/table';
import {
  bumperSeat,
  Camera,
  counterDepth,
  recessedGoal,
  rectangle,
  shaft,
  tilt,
  figureBounds,
  type Vec3,
} from './simulator-camera';
import {beadFinish, TABLE_ACCENTS, type TableStyle} from './table-styles';
import {fieldInlays} from './table-inlays';

import type {TableAppearance, TablePose} from './table-renderer';
type Paint = string | CanvasGradient;
type Palette = Record<Team, Rgb>;
type Stops = [number, string][];
const STEEL: Stops = [
  [0, '#444a52'],
  [0.18, '#bac4cc'],
  [0.32, '#f5fcff'],
  [0.48, '#a8b7c1'],
  [0.55, '#656c72'],
  [0.82, '#aebac2'],
  [1, '#515860'],
];
const RUBBER: Stops = [
  [0, '#090d12'],
  [0.28, '#515861'],
  [0.45, '#2c3037'],
  [1, '#080b10'],
];
const WHITE = {r: 250, g: 250, b: 245};
const GOLD = plastic({r: 236, g: 181, b: 74});
const point = (x: number, y: number, z: number): Vec3 => ({x, y, z});

function shade(c: Rgb, factor: number, light = 0): string {
  return toCss({r: c.r * factor + light, g: c.g * factor + light, b: c.b * factor + light});
}

function plastic(c: Rgb): Stops {
  return [
    [0, shade(c, 0.52)],
    [0.21, shade(c, 1.05, 10)],
    [0.32, shade(c, 1.07, 33)],
    [0.48, toCss(c)],
    [0.8, shade(c, 0.85)],
    [1, shade(c, 0.5)],
  ];
}

const CREAM: Rgb = {r: 226, g: 226, b: 216};
const HAIR: Rgb = {r: 20, g: 21, b: 24};
/** Radius of the head as a share of its height above the rod. */
const HEAD_RADIUS: Record<TableStyle, number> = {
  leonhart: 0.345,
  ullrich: 0.3,
  garlando: 0.25,
  tornado: 0.36,
  bonzini: 0.24,
};

/**
 * Canvas painter for the virtual camera. Static geometry is cached at the current projection.
 * The changing parts are drawn as groups along the x axis, so the shaft never passes in front
 * of its own players when viewing along a rod.
 */
export class CanvasTable {
  private readonly base = document.createElement('canvas');
  private camera!: Camera;
  private ctx: CanvasRenderingContext2D;
  private readonly rods: Rod[];
  constructor(
    private readonly profile: TableProfile,
    private readonly canvas: HTMLCanvasElement,
    private readonly appearance: TableAppearance,
  ) {
    this.base.width = canvas.width;
    this.base.height = canvas.height;
    this.ctx = canvas.getContext('2d')!;
    this.rods = [...profile.rods];
  }

  draw(
    camera: Camera,
    pose: TablePose,
    colors: Palette,
    ballColor = WHITE,
    goals?: Record<Team, number>,
  ): void {
    if (camera !== this.camera) {
      this.camera = camera;
      const display = this.ctx;
      this.ctx = this.base.getContext('2d')!;
      this.drawCabinet();
      this.ctx = display;
      const eye = camera.position;
      this.rods.sort((a, b) => Math.abs(b.x - eye.x) - Math.abs(a.x - eye.x));
    }
    const {ctx, profile} = this;
    ctx.drawImage(this.base, 0, 0);
    const {
      length: L,
      width: W,
      cabinet: {wallHeight: H, wallThickness: t, goalBoxDepth: d},
    } = profile;
    const top = rectangle(-d, -t, L + d, W + t, H);
    // Ends behind the cabinet disappear into the outside edge, never onto the cap.
    ctx.save();
    this.path(top);
    ctx.closePath();
    ctx.rect(0, 0, this.canvas.width, this.canvas.height);
    ctx.clip('evenodd');
    this.drawExtensions(pose, colors, false);
    ctx.restore();
    this.drawCounters(colors, goals);
    ctx.save();
    // Extend the lip opening above each recessed goalkeeper.
    const {min, max} = goalMouth(profile);
    const slot = recessedGoal(profile) ? d * 0.55 : 0;
    this.path([
      point(0, 0, H),
      point(L, 0, H),
      point(L, min, H),
      point(L + slot, min, H),
      point(L + slot, max, H),
      point(L, max, H),
      point(L, W, H),
      point(0, W, H),
      point(0, max, H),
      point(-slot, max, H),
      point(-slot, min, H),
      point(0, min, H),
    ]);
    ctx.clip();
    const ball = pose.ball && {...pose.ball, z: profile.ballDiameter / 2};
    this.drawShadows(pose, ball);

    const drawBall = () => {
      ctx.globalAlpha = pose.estimated ? 0.5 : 1;
      this.sphere(ball!, ball!.z, ballColor);
      ctx.globalAlpha = 1;
    };
    let painted = !ball;
    for (const rod of this.rods) {
      const offset = pose.offsets[rod.index]!;
      const lean =
        pose.tilts?.[rod.index] ??
        tilt(rod, pose.raised[rod.index]!, pose.raisedForward?.[rod.index]);
      if (ball && !painted && this.hidesBall(rod, offset, lean, ball)) {
        drawBall();
        painted = true;
      }
      this.drawRod(rod, offset);
      if (pose.unknown?.includes(rod.index)) ctx.globalAlpha = 0.42;
      for (const y of rod.figures) this.drawFigure(rod, y + offset, lean, colors[rod.team]);
      ctx.globalAlpha = 1;
    }
    if (!painted) drawBall();
    ctx.restore();
    this.drawExtensions(pose, colors, true);
  }

  private drawCabinet(): void {
    const {
      ctx,
      canvas: {width: w, height: h},
      profile,
      camera,
    } = this;
    const {length: L, width: W, cabinet} = profile;
    const {goalBoxDepth: d, wallThickness: t, wallHeight: H, frontDepth: D, goalHeight} = cabinet;
    const eye = camera.position;
    const {style, trim, wood} = this.appearance;
    const accent = TABLE_ACCENTS[style];
    const bg = ctx.createRadialGradient(
      w / 2,
      h * 0.45,
      0,
      w / 2,
      h * 0.5,
      Math.hypot(w, h) * 0.53,
    );
    bg.addColorStop(0, '#34414a');
    bg.addColorStop(1, '#0c1118');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const outer = rectangle(-d, -t, L + d, W + t, H);
    const inner = rectangle(0, 0, L, W, 0);
    const mouth = goalMouth(profile);

    // Show the actual raised rails, including the cabinet faces towards the eye.
    const bottom = rectangle(-d, -t, L + d, W + t, -D);
    ctx.shadowColor = '#030710cc';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 14;
    this.fill(bottom, '#0d1217');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.shadowColor = 'transparent';
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const a = outer[i]!,
        b = outer[j]!;
      const outside = (b.x - a.x) * (eye.y - a.y) - (b.y - a.y) * (eye.x - a.x) < 0;
      if (!outside) continue;
      const panel = [a, b, bottom[j]!, bottom[i]!];
      const panelColor = style === 'leonhart' && a.y !== b.y ? trim : wood;
      if (style === 'leonhart') this.fill(panel, panelColor);
      else
        this.fill(
          panel,
          this.wallGradient(a, b, bottom[i]!, [
            [0, trim],
            [0.16, panelColor],
            [0.78, panelColor],
            [1, '#080e13'],
          ]),
        );
      const stripe = (z: number, height: number, color: string) => {
        this.fill(
          [
            {...a, z},
            {...b, z},
            {...b, z: z - height},
            {...a, z: z - height},
          ],
          color,
        );
      };
      if (style === 'garlando') {
        stripe(-D * 0.13, 21, accent);
        stripe(-D * 0.31, 5, trim);
      } else if (style === 'tornado') {
        stripe(H, 22, trim);
        stripe(-D * 0.16, 28, trim);
        stripe(-D * 0.21, 5, '#d6dbe2');
      } else if (style === 'ullrich' && a.y === b.y) {
        stripe(H * 0.2, 27, trim);
        stripe(-D * 0.05, 5, accent);
        for (const x of [L * 0.22, L * 0.78]) {
          const slot = (u: number, z: number) => point(x + u * L, a.y, z * D);
          const edge = Array.from({length: 24}, (_, j) => {
            const angle = (j * Math.PI) / 12;
            const sign = j < 12 ? 1 : -1;
            return slot(
              sign * 0.046 + (Math.sin(angle) * D * 0.16) / L,
              -0.45 + Math.cos(angle) * 0.16,
            );
          });
          this.fill(edge, '#060e14');
          this.stroke([slot(-0.07, -0.63), slot(0.07, -0.63)], trim, 5);
        }
      }
      if (style !== 'leonhart') {
        stripe(-D * 0.78, 3, '#65717c');
        stripe(-D * 0.85, 10, '#070b11');
      }
    }

    // Top surround and reveal faces, clipped by the playing surface on the near side.
    this.fill(outer, trim);
    if (style !== 'leonhart' && style !== 'bonzini') {
      for (const y of [-t * 0.76, W + t * 0.76]) {
        this.stroke([point(-d, y, H), point(L + d, y, H)], wood, 4);
      }
    }
    for (const x of [0, L]) {
      const at = (u: number, y: number) => point(x + (x === 0 ? -1 : 1) * u * d, y, H);
      if (style === 'garlando' || style === 'bonzini')
        this.fill([at(0, 0), at(1, 0), at(1, W), at(0, W)], wood);
      for (const [a, b] of [
        [0, mouth.min],
        [mouth.max, W],
      ]) {
        if (style === 'ullrich')
          this.fill([at(0.1, a + 10), at(0.9, a + 10), at(0.9, b - 10), at(0.1, b - 10)], wood);
        if (style !== 'leonhart') this.stroke([at(0.82, a + 12), at(0.82, b - 12)], accent, 5);
      }
    }
    this.stroke(outer, style === 'leonhart' ? trim : '#626b74', 2, true);
    ctx.save();
    this.path(rectangle(0, 0, L, W, H));
    ctx.clip();
    for (let i = 0; i < 4; i++) {
      const a = inner[i]!,
        b = inner[(i + 1) % 4]!;
      const topA = {...a, z: H},
        topB = {...b, z: H};
      this.fill(
        [a, b, topB, topA],
        this.wallGradient(a, b, topA, [
          [0, '#617476'],
          [0.16, '#7c888b'],
          [0.3, '#c8d0cf'],
          [1, '#e3e7e5'],
        ]),
      );
      this.stroke([topA, topB], '#b7bdb9', 3);
    }
    for (const x of [0, L]) {
      const outside = x === 0 ? -1 : 1;
      const cut = (eye.x - x) * outside > 0;
      const a = point(x, mouth.min, 0),
        b = point(x, mouth.max, 0);
      if (!cut) {
        this.fill(
          [a, b, {...b, z: goalHeight}, {...a, z: goalHeight}],
          style === 'leonhart'
            ? trim
            : this.gradient(a, {...a, z: goalHeight}, [
                [0, '#2b424e'],
                [1, '#4d6876'],
              ]),
        );
        this.stroke(
          [a, {...a, z: goalHeight}, {...b, z: goalHeight}, b],
          style === 'leonhart' ? trim : '#444d55',
          5,
        );
      }
    }
    this.fill(inner, this.appearance.surface);
    this.fill(
      inner,
      this.gradient(inner[0]!, inner[2]!, [
        [0, '#00060318'],
        [0.46, '#feffee08'],
        [1, '#00060318'],
      ]),
    );
    for (const {color, points} of fieldInlays(profile, style)) {
      this.fill(
        points.map((p) => ({...p, z: 0})),
        color,
      );
    }
    if (profile.rods[0]!.figures.length === 1) {
      for (const c of inner) {
        const x = c.x === 0 ? 1 : -1,
          y = c.y === 0 ? 1 : -1;
        this.fill([c, {...c, x: c.x + x * mouth.min}, {...c, y: c.y + y * mouth.min}], '#c1f3cf10');
      }
    }
    for (const m of profile.markings) {
      const path = markingPath(m).map((p) => ({...p, z: 0}));
      if (m.kind === 'dot') this.fill(path, '#f5f8ee');
      else this.stroke(path, '#f5f8ee', profile.markingWidth, m.kind === 'circle');
    }
    // Ambient occlusion at the foot of the boards.
    for (let i = 0; i < 4; i++) {
      const a = inner[i]!,
        b = inner[(i + 1) % 4]!;
      const away = (p: Vec3) => ({
        ...p,
        x: p.x + Math.sign(a.y - b.y) * 35,
        y: p.y + Math.sign(b.x - a.x) * 35,
      });
      this.fill(
        [a, b, away(b), away(a)],
        this.wallGradient(a, b, away(a), [
          [0, '#0819185c'],
          [1, '#08191800'],
        ]),
      );
    }
    this.stroke(inner, '#b8cac3', 2, true);
    ctx.restore();
  }

  /** Recessed mechanical score counters sit behind the goals on the end panels. */
  private drawCounters(colors: Palette, goals?: Record<Team, number>): void {
    const {style} = this.appearance;
    const depth = counterDepth(this.profile);
    const {
      length: L,
      width: W,
      cabinet: {goalBoxDepth: d, wallHeight: z},
    } = this.profile;
    for (const x of [0, L]) {
      const direction = x === 0 ? -1 : 1;
      const team = x === 0 ? 'home' : 'away';
      const center = W / 2;
      const color = colors[team];
      const at = (u: number, y: number) => point(x + direction * d * u, center + y, z);
      const half = this.profile.goalWidth / 2;
      if (recessedGoal(this.profile)) {
        this.fill(
          [at(0, -half), at(0.55, -half), at(0.55, half), at(0, half)],
          style === 'leonhart'
            ? this.appearance.trim
            : this.gradient(at(0, 0), at(0.55, 0), [
                [0, '#4d6876'],
                [1, '#283944'],
              ]),
        );
        this.stroke(
          [at(0.02, -half - 4), at(0.55, -half - 4), at(0.55, half + 4), at(0.02, half + 4)],
          style === 'leonhart' ? TABLE_ACCENTS.leonhart : toCss(color),
          9,
        );
        this.stroke(
          [at(0.42, -half), at(0.42, half)],
          style === 'leonhart' ? TABLE_ACCENTS.leonhart : '#8097a0',
          2,
        );
      }
      if (!goals && style !== 'garlando' && style !== 'tornado') continue;
      this.stroke([at(depth, -121), at(depth, 121)], '#090e14', 38);
      this.stroke([at(depth, -121), at(depth, 121)], '#aab6bd', 5);
      const finishes = {dark: RUBBER, accent: GOLD, liner: plastic(WHITE), team: plastic(color)};
      for (let i = 0; i < 10; i++) {
        const shift = goals ? (i < goals[team] ? -26 : 26) : 0;
        const y = direction * ((i - 4.5) * 18 + shift);
        this.tube(at(depth, y - 8), at(depth, y + 8), 26, finishes[beadFinish(style, i)]);
      }
      if (style === 'tornado') {
        const y = -direction * 262;
        this.stroke([at(depth, y - 43), at(depth, y + 43)], '#b7bdc3', 6);
        for (let i = 0; i < 3; i++) {
          const dy = y + direction * (i * 13 + 4);
          this.tube(at(depth, dy - 5), at(depth, dy + 5), 28, plastic(color));
        }
      }
    }
  }

  private drawShadows(pose: TablePose, ball: Vec3 | null): void {
    const {ctx, profile} = this;
    ctx.save();
    this.path(rectangle(0, 0, profile.length, profile.width, 0));
    ctx.clip();
    for (const rod of profile.rods) {
      const x = rod.x;
      this.stroke([point(x + 10, 0, 0), point(x + 10, profile.width, 0)], '#07191a12', 23);
      for (const fy of rod.figures) {
        const y = fy + pose.offsets[rod.index]!;
        const lean =
          pose.tilts?.[rod.index] ??
          tilt(rod, pose.raised[rod.index]!, pose.raisedForward?.[rod.index]);
        const sine = Math.sin((lean * Math.PI) / 2);
        this.shadow(point(x + 9 - 13 * sine, y - 9, 0), 43 + 46 * Math.abs(sine), 46, 0.3);
        if (Math.abs(lean) < 1)
          this.shadow(
            point(x + 2 - profile.figure.pivotToFoot * sine, y - 2, 0),
            25,
            22,
            0.55 * (1 - Math.abs(lean)),
          );
      }
    }
    if (ball) this.shadow(point(ball.x + 3, ball.y - 3, 0), ball.z * 1.65, ball.z * 1.65, 0.85);
    ctx.restore();
  }

  /** Project a soft contact shadow into the field plane. */
  private shadow(center: Vec3, rx: number, ry: number, opacity: number): void {
    const {camera, ctx} = this;
    const p = camera.project(center);
    const a = camera.project({...center, x: center.x + rx});
    const b = camera.project({...center, y: center.y + ry});
    ctx.save();
    ctx.transform(a.x - p.x, a.y - p.y, b.x - p.x, b.y - p.y, p.x, p.y);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, '#020a10');
    gradient.addColorStop(1, '#020a1000');
    ctx.fillStyle = gradient;
    ctx.globalAlpha = opacity;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  /** The inside and outside of a bearing are separated by the actual wall thickness.
   * In between, the shaft is enclosed by the wall and must not be painted. */
  private drawExtensions(pose: TablePose, colors: Palette, front: boolean): void {
    const {profile, camera} = this;
    const {width: W, rodHeight, rodDiameter: D, cabinet} = profile;
    for (const rod of this.rods) {
      const [far, handle] = shaft(profile, rod, pose.offsets[rod.index]!);
      const at = (y: number) => point(rod.x, y, rodHeight);
      for (const side of [-1, 1]) {
        const edge = (side < 0 ? 0 : W) + side * cabinet.wallThickness;
        if ((camera.position.y - edge) * side > 0 !== front) continue;
        const rim = edge + side * 7;
        if (front) this.bearing(at(edge), at(rim));
        const grip = (handle.y - W / 2) * side > 0;
        if (!grip) {
          this.tube(at(rim), far, D, STEEL);
          this.tube(far, at(far.y - side * 9), D + 2, RUBBER);
          continue;
        }
        const start = handle.y - side * cabinet.handleLength;
        this.tube(at(rim), at(start), D, STEEL);
        const style = this.appearance.style;
        const finish =
          style === 'tornado' ? GOLD : style === 'garlando' ? plastic(colors[rod.team]) : RUBBER;
        this.tube(at(start), handle, 2.1 * D, finish);
        if (style === 'tornado') {
          for (const u of [0.04, 0.11, 0.88, 0.95]) {
            const y = start + side * cabinet.handleLength * u;
            this.tube(at(y - 1), at(y + 1), D * 2.16, RUBBER);
          }
          this.disc(handle, D * 0.4, '#a5afb8');
          continue;
        }
        if (this.appearance.style === 'ullrich') {
          const y = start + side * cabinet.handleLength * 0.1;
          this.tube(at(y - 3), at(y + 3), D * 2.13, STEEL);
          this.disc(handle, D * 0.36, '#a5afb8');
          continue;
        }
        if (style !== 'leonhart') {
          for (let i = 1; i <= 8; i++) {
            const y = start + ((handle.y - start) * i) / 9;
            this.tube(at(y - side), at(y + side), 2.13 * D, [
              [0, '#04080c'],
              [1, '#131a23'],
            ]);
          }
          for (const t of [0.06, 0.94]) {
            const y = start + (handle.y - start) * t;
            this.tube(
              at(y - side * 3),
              at(y + side * 3),
              2.2 * D,
              plastic(style === 'garlando' ? WHITE : colors[rod.team]),
            );
          }
        }
      }
    }
  }

  private bearing(base: Vec3, rim: Vec3): void {
    const D = this.profile.rodDiameter;
    if (this.appearance.style === 'ullrich') this.disc(base, D * 1.6, this.appearance.trim);
    this.tube(base, rim, D * 2.7, RUBBER);
    this.disc(rim, D * 1.37, '#1c232b');
    this.disc(rim, D * 0.87, '#7d858d');
    this.disc(rim, D * 0.64, '#141b20');
  }

  private drawRod(rod: Rod, offset: number): void {
    const {profile, camera} = this;
    const {width: W, rodHeight, rodDiameter: D} = profile;
    const at = (y: number) => point(rod.x, y, rodHeight);
    for (const y of [0, W]) {
      const inward = y === 0 ? 1 : -1;
      if ((camera.position.y - y) * inward > 0) this.bearing(at(y), at(y + inward * 7));
    }
    this.tube(at(7), at(W - 7), D, STEEL);
    for (const side of [-1, 1]) {
      const y = bumperSeat(profile, rod, side) + offset;
      this.tube(at(y), at(y + side * 15), D * 1.75, RUBBER);
      this.tube(at(y + side * 15), at(y + side * 17), D * 1.7, STEEL);
    }
  }

  private disc(center: Vec3, r: number, paint: Paint): void {
    const {x, y, z} = center;
    this.fill(
      Array.from({length: 16}, (_, i) => {
        const a = (i * Math.PI) / 8;
        return point(x + r * Math.cos(a), y, z + r * Math.sin(a));
      }),
      paint,
    );
  }

  /** A moulded figure made of tapered sections around the real pivot. The quarter turn is
   * applied to all parts, including the fastening screw and ridged striking face. */
  private drawFigure(rod: Rod, y: number, lean: number, color: Rgb): void {
    const {profile, camera} = this;
    const {
      footWidth,
      footDepth,
      chestWidth,
      headAbovePivot: head,
      pivotToFoot: foot,
    } = profile.figure;
    const facing = rod.team === 'home' ? 1 : -1;
    const angle = (lean * Math.PI) / 2;
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    const at = (z: number, dy = 0, front = 0) =>
      point(
        rod.x + z * sin + front * facing * cos,
        y + dy,
        profile.rodHeight + z * cos - front * facing * sin,
      );
    const {style} = this.appearance;
    const paint = plastic(color);
    const legs = style === 'bonzini' ? plastic(CREAM) : paint;
    const boots = style === 'bonzini' ? RUBBER : paint;
    // Construct a tapered silhouette from the convex hull of two projected cross sections.
    const shell = (
      z0: number,
      w0: number,
      d0: number,
      z1: number,
      w1: number,
      d1: number,
      finish = paint,
    ) => {
      const section = (z: number, w: number, d: number) => [
        at(z, -w / 2, -d * 0.32),
        at(z, -w * 0.31, -d / 2),
        at(z, w * 0.31, -d / 2),
        at(z, w / 2, -d * 0.32),
        at(z, w / 2, d * 0.32),
        at(z, w * 0.31, d / 2),
        at(z, -w * 0.31, d / 2),
        at(z, -w / 2, d * 0.32),
      ];
      const points = [...section(z0, w0, d0), ...section(z1, w1, d1)].map((p) => camera.project(p));
      const hull = convexHull(points);
      const a = camera.project(at(z0)),
        b = camera.project(at(z1));
      let nx = a.y - b.y,
        ny = b.x - a.x;
      const length = Math.hypot(nx, ny);
      if (length < 0.1) {
        nx = 1;
        ny = 0;
      } else {
        nx /= length;
        ny /= length;
      }
      if (nx + ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      const width = hull.map((p) => p.x * nx + p.y * ny);
      const left = Math.min(...width),
        right = Math.max(...width);
      const g = this.ctx.createLinearGradient(nx * left, ny * left, nx * right, ny * right);
      for (const [t, c] of finish) g.addColorStop(t, c);
      this.ctx.fillStyle = g;
      this.screenPath(hull);
      this.ctx.fill();
    };
    const pivot = at(0);
    const drawBoot = () => {
      shell(-foot, footWidth, footDepth, -foot * 0.76, footWidth, footDepth * 0.66, boots);
      const side = camera.depth(at(0, 0, 1)) < camera.depth(pivot) ? 1 : -1;
      for (const t of [0.06, 0.12, 0.18]) {
        const d = side * footDepth * (0.5 - t * 0.68);
        this.stroke(
          [at(-foot * (1 - t), -0.42 * footWidth, d), at(-foot * (1 - t), 0.42 * footWidth, d)],
          '#0a112539',
          1.8,
        );
      }
    };
    const drawLeg = () =>
      shell(
        -foot * 0.78,
        footWidth * 0.84,
        footDepth * 0.6,
        -foot * 0.21,
        chestWidth * 0.7,
        footDepth * 0.72,
        legs,
      );
    const drawBody = () => {
      shell(-foot * 0.28, chestWidth * 0.75, 20, head * 0.24, chestWidth, 26);
      shell(head * 0.22, chestWidth, 26, head * 0.47, chestWidth * 0.58, 18);
      const side = camera.depth(at(0, 0, 1)) < camera.depth(pivot) ? 1 : -1;
      if (Math.abs(camera.depth(at(0, 0, 1)) - camera.depth(pivot)) > 0.45) {
        if (style === 'ullrich') this.sphere(at(0, 0, 13 * side), 3, {r: 9, g: 13, b: 16});
        else if (style === 'leonhart')
          this.sphere(at(0, 0, 12 * side), 4.3, {r: 155, g: 166, b: 171});
      }
    };
    const drawHead = () => {
      const r = head * HEAD_RADIUS[style];
      if (style === 'tornado') shell(head * 0.6, 28, 28, head * 0.7, 28, 28);
      if (style === 'bonzini') {
        this.sphere(at(head - r), r, HAIR);
        this.sphere(at(head - r - 3), r, CREAM);
      } else this.sphere(at(head - r), r, color);
    };
    if (camera.depth(at(head)) < camera.depth(pivot)) {
      drawBoot();
      drawLeg();
      drawBody();
      drawHead();
    } else {
      drawHead();
      drawBody();
      drawLeg();
      drawBoot();
    }
  }

  private sphere(center: Vec3, r: number, color: Rgb): void {
    const {camera, ctx} = this;
    const p = camera.project(center);
    const radius = r * camera.scaleAt(center);
    const g = ctx.createRadialGradient(
      p.x - radius * 0.34,
      p.y - radius * 0.37,
      0,
      p.x,
      p.y,
      radius,
    );
    g.addColorStop(0, shade(color, 1.08, 96));
    g.addColorStop(0.21, shade(color, 1.04, 18));
    g.addColorStop(0.57, toCss(color));
    g.addColorStop(1, shade(color, 0.74));
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = g;
    ctx.fill();
  }

  private hidesBall(rod: Rod, offset: number, lean: number, ball: Vec3): boolean {
    const {camera, profile} = this;
    const eye = camera.position;
    const {rodHeight: z, rodDiameter} = profile;
    const dx = ball.x - eye.x,
      dz = ball.z - eye.z;
    // Closest point on the view ray to the rod axis in the x/z plane.
    const t = ((rod.x - eye.x) * dx + (z - eye.z) * dz) / (dx * dx + dz * dz);
    if (
      t > 0 &&
      t < 1 &&
      Math.hypot(eye.x + t * dx - rod.x, eye.z + t * dz - z) < rodDiameter / 2 + ball.z
    )
      return true;
    return rod.figures.some((y) =>
      camera.hides(ball, ...figureBounds(profile, rod, y + offset, lean), ball.z),
    );
  }

  /** A projected cylindrical section with the correct diameter at both ends. */
  private tube(a: Vec3, b: Vec3, diameter: number, stops: Stops): void {
    const {camera, ctx} = this;
    const pa = camera.project(a),
      pb = camera.project(b);
    const length = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    if (length < 0.01) return;
    const nx = -(pb.y - pa.y) / length,
      ny = (pb.x - pa.x) / length;
    const wa = (diameter / 2) * camera.scaleAt(a),
      wb = (diameter / 2) * camera.scaleAt(b);
    const g = ctx.createLinearGradient(
      pa.x + nx * wa,
      pa.y + ny * wa,
      pa.x - nx * wa,
      pa.y - ny * wa,
    );
    for (const [t, c] of stops) g.addColorStop(t, c);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(pa.x + nx * wa, pa.y + ny * wa);
    ctx.lineTo(pb.x + nx * wb, pb.y + ny * wb);
    ctx.lineTo(pb.x - nx * wb, pb.y - ny * wb);
    ctx.lineTo(pa.x - nx * wa, pa.y - ny * wa);
    ctx.fill();
  }

  /** The direction of steepest shading is perpendicular to the projected edge, even if a
   * vertical in world space points diagonally across the screen. */
  private wallGradient(a: Vec3, b: Vec3, top: Vec3, stops: Stops): CanvasGradient {
    const p = this.camera.project(a),
      q = this.camera.project(b),
      r = this.camera.project(top);
    const dx = q.x - p.x,
      dy = q.y - p.y;
    const k = ((r.y - p.y) * dx - (r.x - p.x) * dy) / (dx * dx + dy * dy);
    const g = this.ctx.createLinearGradient(p.x, p.y, p.x - k * dy, p.y + k * dx);
    for (const [t, c] of stops) g.addColorStop(t, c);
    return g;
  }

  private gradient(a: Vec3, b: Vec3, stops: Stops): CanvasGradient {
    const p = this.camera.project(a),
      q = this.camera.project(b);
    const g = this.ctx.createLinearGradient(p.x, p.y, q.x, q.y);
    for (const [t, c] of stops) g.addColorStop(t, c);
    return g;
  }

  private fill(points: Vec3[], paint: Paint): void {
    this.ctx.fillStyle = paint;
    this.path(points);
    this.ctx.fill();
  }

  private stroke(points: Vec3[], color: string, width: number, closed = false): void {
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = Math.max(0.6, width * this.camera.scaleAt(points[0]!));
    this.path(points);
    if (closed) this.ctx.closePath();
    this.ctx.stroke();
  }

  private path(points: Vec3[]): void {
    this.screenPath(points.map((p) => this.camera.project(p)));
  }

  private screenPath(points: Point[]): void {
    this.ctx.beginPath();
    for (const p of points) this.ctx.lineTo(p.x, p.y);
  }
}
