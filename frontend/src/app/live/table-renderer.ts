import type {Rgb} from '../vision/color';
import type {TableProfile, Team} from '../vision/table';
import type {Camera} from './simulator-camera';
import type {Situation} from './situation';
import {CanvasTable} from './canvas-table';
import type {ThreeTable} from './three-table';
import {DEFAULT_TABLE_STYLE, TABLE_STYLES, type TableAppearance} from './table-styles';
export type {TableAppearance} from './table-styles';

export const DEFAULT_APPEARANCE = TABLE_STYLES[DEFAULT_TABLE_STYLE];
export type TablePose = Omit<Situation, 'unknown'> & {unknown?: number[]};
type Frame = [Camera, TablePose, Record<Team, Rgb>, Rgb?, Record<Team, number>?];

/** The display canvas stays stable for captureStream and paused photos. A lazy WebGL scene
 * replaces the CPU renderer once ready. Browsers without WebGL2 never fetch Three.js. */
export class TableRenderer {
  private appearance = DEFAULT_APPEARANCE;
  private gl?: ThreeTable;
  private fallback?: CanvasTable;
  private latest?: Frame;
  private disposed = false;
  private readonly context: CanvasRenderingContext2D;

  constructor(
    private readonly profile: TableProfile,
    private readonly canvas: HTMLCanvasElement,
  ) {
    this.context = canvas.getContext('2d')!;
    if (typeof WebGL2RenderingContext !== 'undefined') void this.load();
  }

  private async load(): Promise<void> {
    const surface = document.createElement('canvas');
    surface.width = this.canvas.width;
    surface.height = this.canvas.height;
    const context = surface.getContext('webgl2', {antialias: true, alpha: false});
    if (!context) return;
    try {
      const {ThreeTable} = await import('./three-table');
      if (this.disposed) {
        context.getExtension('WEBGL_lose_context')?.loseContext();
        return;
      }
      this.gl = new ThreeTable(this.profile, surface, context, this.appearance);
      surface.addEventListener(
        'webglcontextlost',
        () => {
          if (this.disposed) return;
          this.gl?.dispose();
          this.gl = undefined;
          this.refresh();
        },
        {once: true},
      );
      this.fallback = undefined;
      this.refresh();
    } catch (error) {
      console.warn('3D-Tisch verwendet die Canvas-Darstellung.', error);
      this.gl?.dispose();
      this.gl = undefined;
      this.refresh();
    }
  }

  setAppearance(appearance: TableAppearance): void {
    this.appearance = appearance;
    this.gl?.setAppearance(appearance);
    this.fallback = undefined;
    this.refresh();
  }

  draw(...frame: Frame): void {
    this.latest = frame;
    this.refresh();
  }

  private refresh(): void {
    if (!this.latest || this.disposed) return;
    if (this.gl) {
      this.gl.draw(...this.latest);
      this.context.drawImage(this.gl.canvas, 0, 0);
    } else {
      this.fallback ??= new CanvasTable(this.profile, this.canvas, this.appearance);
      this.fallback.draw(...this.latest);
    }
    const [view, pose] = this.latest;
    // A mirror is never fed back to the detector. Flag a measured ball behind an occluder.
    if (pose.unknown && pose.ball) {
      const center = {...pose.ball, z: this.profile.ballDiameter / 2};
      const p = view.project(center);
      const ctx = this.context;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (center.z + 9) * view.scaleAt(center), 0, Math.PI * 2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#15201ecc';
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffe68d';
      ctx.stroke();
    }
    const active = this.gl ? 'three' : 'canvas';
    if (this.canvas.dataset && this.canvas.dataset['renderer'] !== active)
      this.canvas.dataset['renderer'] = active;
  }

  dispose(): void {
    this.disposed = true;
    this.gl?.dispose();
    this.latest = undefined;
  }
}
