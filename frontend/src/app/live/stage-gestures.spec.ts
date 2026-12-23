import { describe, expect, it, vi } from 'vitest';
import { TABLE } from '../vision/active-table';
import { type PointerPhase, StageGestures } from './stage-gestures';
import { TableSimulator } from './table-simulator';

function touch(
  gestures: StageGestures,
  simulator: TableSimulator,
  stage: HTMLElement,
  phase: PointerPhase,
  pointerId: number,
  x: number,
  y: number,
): void {
  const event = new Event('pointer') as PointerEvent;
  Object.defineProperties(event, {
    currentTarget: { value: stage },
    pointerId: { value: pointerId },
    pointerType: { value: 'touch' },
    clientX: { value: x },
    clientY: { value: y },
    button: { value: 0 },
    altKey: { value: false },
    shiftKey: { value: false },
  });
  gestures.pointer(event, phase, simulator);
}

function setup() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const simulator = new TableSimulator(TABLE);
  const stage = document.createElement('div');
  Object.defineProperty(stage, 'setPointerCapture', { value: vi.fn() });
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 180));
  const gestures = new StageGestures(() => false);
  return { simulator, stage, gestures };
}

describe('simulator touch gestures', () => {
  it('uses two fingers to rotate and zoom instead of completing a play gesture', () => {
    const { simulator, stage, gestures } = setup();
    const initial = simulator.view();
    const pointerDown = vi.spyOn(simulator, 'pointerDown');
    const pointerMove = vi.spyOn(simulator, 'pointerMove');
    const pointerCancel = vi.spyOn(simulator, 'pointerCancel');
    const pointerUp = vi.spyOn(simulator, 'pointerUp');
    try {
      touch(gestures, simulator, stage, 'down', 1, 80, 80);
      touch(gestures, simulator, stage, 'move', 1, 90, 90);
      touch(gestures, simulator, stage, 'down', 2, 140, 80);
      touch(gestures, simulator, stage, 'move', 2, 180, 60);
      touch(gestures, simulator, stage, 'up', 1, 90, 90);
      touch(gestures, simulator, stage, 'up', 2, 180, 60);

      expect(pointerDown).toHaveBeenCalledOnce();
      expect(pointerMove).toHaveBeenCalledOnce();
      expect(pointerCancel).toHaveBeenCalledOnce();
      expect(pointerUp).not.toHaveBeenCalled();
      expect(simulator.view().azimuth).not.toBe(initial.azimuth);
      expect(simulator.view().elevation).toBeLessThan(initial.elevation);
      expect(simulator.view().zoom).toBeGreaterThan(initial.zoom);
    } finally {
      simulator.stop();
      vi.restoreAllMocks();
    }
  });

  it('keeps a single finger in play mode', () => {
    const { simulator, stage, gestures } = setup();
    const initial = simulator.view();
    const pointerDown = vi.spyOn(simulator, 'pointerDown');
    const pointerUp = vi.spyOn(simulator, 'pointerUp');
    const pointerCancel = vi.spyOn(simulator, 'pointerCancel');
    try {
      touch(gestures, simulator, stage, 'down', 1, 80, 80);
      touch(gestures, simulator, stage, 'up', 1, 80, 80);

      expect(pointerDown).toHaveBeenCalledOnce();
      expect(pointerUp).toHaveBeenCalledOnce();
      expect(pointerCancel).not.toHaveBeenCalled();
      expect(simulator.view()).toEqual(initial);
    } finally {
      simulator.stop();
      vi.restoreAllMocks();
    }
  });
});
