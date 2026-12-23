import type {Point} from '../vision/geometry';
import type {TableSimulator} from './table-simulator';

/** Holding Shift turns, tilts and zooms the simulator camera this much slower. */
const FINE_CAMERA_SPEED = 0.25;

export type PointerPhase = 'down' | 'move' | 'up';

/**
 * Pointer and wheel on the simulator picture: playing (setting and shooting the ball, sliding
 * and raising rods) or moving the camera. With a mouse the camera turns in both modes: right or
 * middle button, or Alt + drag. Two-finger touch gestures move the camera in either mode.
 */
export class StageGestures {
  private readonly pointers = new Map<number, Point>();
  private readonly touchPointers = new Map<number, Point>();
  private pinchDistance: number | null = null;
  private pinchCenter: Point | null = null;
  private pinchAngle: number | null = null;
  private touchOrbiting = false;

  /** @param cameraMode dragging moves the camera instead of playing */
  constructor(private readonly cameraMode: () => boolean) {}

  pointer(event: PointerEvent, phase: PointerPhase, simulator: TableSimulator): void {
    const stage = event.currentTarget as HTMLElement;
    const point = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'touch') {
      if (phase === 'down') {
        this.touchPointers.set(event.pointerId, point);
        if (this.touchPointers.size >= 2 && !this.touchOrbiting) {
          this.touchOrbiting = true;
          simulator.pointerCancel();
          this.pointers.clear();
          for (const [id, touch] of this.touchPointers) {
            stage.setPointerCapture(id);
            this.pointers.set(id, touch);
          }
          this.startPinch();
          return;
        }
      } else if (phase === 'move') {
        if (this.touchPointers.has(event.pointerId)) {
          this.touchPointers.set(event.pointerId, point);
        }
      } else {
        this.touchPointers.delete(event.pointerId);
      }
    }

    const orbiting =
      phase === 'down'
        ? this.cameraMode() ||
          event.button === 1 ||
          event.button === 2 ||
          event.altKey ||
          this.touchOrbiting
        : this.pointers.has(event.pointerId);
    if (orbiting) {
      this.orbit(event, phase, stage, simulator);
      if (
        phase === 'up' &&
        event.pointerType === 'touch' &&
        this.touchOrbiting &&
        this.touchPointers.size === 0
      ) {
        this.touchOrbiting = false;
        this.pointers.clear();
        this.resetPinch();
      }
      return;
    }
    const rect = stage.getBoundingClientRect();
    const p = {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
    if (phase === 'down') {
      stage.setPointerCapture(event.pointerId);
      simulator.pointerDown(p);
    } else if (phase === 'move') {
      simulator.pointerMove(p);
    } else {
      simulator.pointerUp();
    }
  }

  wheel(event: WheelEvent, simulator: TableSimulator): void {
    event.preventDefault();
    const view = simulator.view();
    // Browsers turn Shift + wheel into horizontal scrolling.
    const delta = event.deltaY || event.deltaX;
    const speed = event.shiftKey ? FINE_CAMERA_SPEED : 1;
    simulator.setView({ ...view, zoom: view.zoom * Math.exp(-delta * 0.0015 * speed) });
  }

  /**
   * One finger turns and tilts the camera; two fingers also rotate and zoom. Shift moves it finely.
   */
  private orbit(
    event: PointerEvent,
    phase: PointerPhase,
    stage: HTMLElement,
    simulator: TableSimulator,
  ): void {
    const point = { x: event.clientX, y: event.clientY };
    if (phase === 'down') {
      stage.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, point);
      this.resetPinch();
      if (this.pointers.size >= 2) this.startPinch();
      return;
    }
    if (phase === 'up') {
      this.pointers.delete(event.pointerId);
      this.resetPinch();
      return;
    }
    const previous = this.pointers.get(event.pointerId);
    if (!previous) {
      return;
    }
    this.pointers.set(event.pointerId, point);
    const view = simulator.view();
    const speed = event.shiftKey ? FINE_CAMERA_SPEED : 1;
    if (this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const center = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
      const angle = Math.atan2(b!.y - a!.y, b!.x - a!.x);
      if (
        this.pinchDistance !== null &&
        this.pinchDistance > 0 &&
        this.pinchCenter &&
        this.pinchAngle !== null
      ) {
        const twist = Math.atan2(
          Math.sin(angle - this.pinchAngle),
          Math.cos(angle - this.pinchAngle),
        );
        simulator.setView({
          ...view,
          azimuth:
            view.azimuth -
            ((center.x - this.pinchCenter.x) * 0.4 + (twist * 180) / Math.PI) * speed,
          elevation: view.elevation + (center.y - this.pinchCenter.y) * 0.3 * speed,
          zoom: view.zoom * (distance / this.pinchDistance),
        });
      }
      this.pinchDistance = distance;
      this.pinchCenter = center;
      this.pinchAngle = angle;
      return;
    }
    simulator.setView({
      ...view,
      azimuth: view.azimuth - (point.x - previous.x) * 0.4 * speed,
      elevation: view.elevation + (point.y - previous.y) * 0.3 * speed,
    });
  }

  private startPinch(): void {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return;
    this.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
    this.pinchCenter = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.pinchAngle = Math.atan2(b.y - a.y, b.x - a.x);
  }

  private resetPinch(): void {
    this.pinchDistance = null;
    this.pinchCenter = null;
    this.pinchAngle = null;
  }
}
