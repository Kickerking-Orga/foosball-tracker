import type {Point} from '../vision/geometry';
import type {TableSimulator} from './table-simulator';

/** Holding Shift turns, tilts and zooms the simulator camera this much slower. */
const FINE_CAMERA_SPEED = 0.25;

export type PointerPhase = 'down' | 'move' | 'up';

/**
 * Pointer and wheel on the simulator picture: playing (setting and shooting the ball, sliding
 * and raising rods) or moving the camera. With a mouse the camera turns in both modes: right or
 * middle button, or Alt + drag.
 */
export class StageGestures {
  private readonly pointers = new Map<number, Point>();
  private pinchDistance: number | null = null;

  /** @param cameraMode dragging moves the camera instead of playing */
  constructor(private readonly cameraMode: () => boolean) {
  }

  pointer(event: PointerEvent, phase: PointerPhase, simulator: TableSimulator): void {
    const stage = event.currentTarget as HTMLElement;
    const orbiting =
      phase === 'down'
      ? this.cameraMode() || event.button === 1 || event.button === 2 || event.altKey
      : this.pointers.has(event.pointerId);
    if (orbiting) {
      this.orbit(event, phase, stage, simulator);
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
    }
    else if (phase === 'move') {
      simulator.pointerMove(p);
    }
    else {
      simulator.pointerUp();
    }
  }

  wheel(event: WheelEvent, simulator: TableSimulator): void {
    event.preventDefault();
    const view = simulator.view();
    // Browsers turn Shift + wheel into horizontal scrolling.
    const delta = event.deltaY || event.deltaX;
    const speed = event.shiftKey ? FINE_CAMERA_SPEED : 1;
    simulator.setView({...view, zoom: view.zoom * Math.exp(-delta * 0.0015 * speed)});
  }

  /** One finger turns and tilts the camera, two fingers zoom. Shift moves it finely. */
  private orbit(
    event: PointerEvent,
    phase: PointerPhase,
    stage: HTMLElement,
    simulator: TableSimulator,
  ): void {
    const point = {x: event.clientX, y: event.clientY};
    if (phase === 'down') {
      stage.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, point);
      this.pinchDistance = null;
      return;
    }
    if (phase === 'up') {
      this.pointers.delete(event.pointerId);
      this.pinchDistance = null;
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
      if (this.pinchDistance) {
        simulator.setView({...view, zoom: view.zoom * (distance / this.pinchDistance)});
      }
      this.pinchDistance = distance;
      return;
    }
    simulator.setView({
                        ...view,
                        azimuth: view.azimuth - (point.x - previous.x) * 0.4 * speed,
                        elevation: view.elevation + (point.y - previous.y) * 0.3 * speed,
                      });
  }
}
