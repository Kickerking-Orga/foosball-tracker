import { describe, expect, it, vi } from 'vitest';
import type { Calibration } from '../vision/calibration';
import { type FrameResult, TableProjection } from '../vision/frame-analyzer';
import { LEONHART_PRO_TOURNAMENT as table } from '../vision/leonhart';
import { DEFAULT_SETTINGS } from './live-storage';
import { drawOverlay } from './overlay';

const colors = { home: { r: 25, g: 25, b: 25 }, away: { r: 140, g: 170, b: 65 } };
const calibration: Calibration = {
  corners: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ],
  homeColor: colors.home,
  awayColor: colors.away,
};
const projection = new TableProjection(table, calibration, 556, 340);
const rod = table.rods[0]!;
const result: FrameResult = {
  time: 0,
  ball: { x: 600, y: 300 },
  tracked: { x: 600, y: 300 },
  speed: 0,
  rods: [{ rod, figures: [rod.figures[0]!], seen: [true] }],
  lanes: null,
  positions: null,
  straightOpen: false,
  measured: null,
  event: null,
  goal: null,
};

function recordingContext() {
  const arc = vi.fn();
  const context = {
    canvas: { width: 556, height: 340 },
    clearRect: vi.fn(),
    save: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    clip: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    arc,
    fill: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
  };
  return { context: context as unknown as CanvasRenderingContext2D, arc };
}

describe('video detection circles', () => {
  it('marks a confirmed alternative and omits the competing ball circle', () => {
    const { context, arc } = recordingContext();
    const guess = { x: 250, y: 120 };
    drawOverlay(context, {
      result: { ...result, guess },
      projection,
      profile: table,
      colors,
      trail: [],
      lanes: false,
      showDetectionCircles: true,
    });
    const point = projection.ballToImage(guess);
    expect(context.fillText).toHaveBeenCalledWith('≈', point.x, point.y);
    expect(arc).toHaveBeenCalledTimes(1); // The figure only.
  });

  it('keeps figure and ball circles off by default and draws them when enabled', () => {
    expect(DEFAULT_SETTINGS.showDetectionCircles).toBe(false);
    const hidden = recordingContext();
    drawOverlay(hidden.context, {
      result,
      projection,
      profile: table,
      colors,
      trail: [],
      lanes: false,
    });
    expect(hidden.arc).not.toHaveBeenCalled();

    const visible = recordingContext();
    drawOverlay(visible.context, {
      result,
      projection,
      profile: table,
      colors,
      trail: [],
      lanes: false,
      showDetectionCircles: true,
    });
    expect(visible.arc).toHaveBeenCalledTimes(2);
  });
});
