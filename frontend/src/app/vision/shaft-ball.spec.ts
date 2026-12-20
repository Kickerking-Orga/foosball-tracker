import {describe, expect, it} from 'vitest';
import type {FrameData} from './color';
import type {RodObservation} from './figure-detector';
import {TableProjection} from './frame-analyzer';
import {distance} from './geometry';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';
import {ShaftBall} from './shaft-ball';

const rod = table.rods[6]!;
const row: RodObservation = {rod, figures: rod.figures, seen: [true, true]};
const overhead = new TableProjection(
  table,
  {
    corners: [
      {x: 0, y: 0},
      {x: 1, y: 0},
      {x: 1, y: 1},
      {x: 0, y: 1},
    ],
  },
  556,
  340,
);
const angled = new TableProjection(
  table,
  {
    corners: [
      {x: 0.06, y: 0.05},
      {x: 0.13, y: 0.88},
      {x: 0.87, y: 0.97},
      {x: 0.95, y: 0.05},
    ],
  },
  360,
  540,
);

function scene(
  view: TableProjection,
  kind: 'split' | 'shade' | 'reflection' | 'stripe' | 'oneEdge',
  y = rod.figures[0]!,
) {
  const {width, height} = view;
  const frame: FrameData = {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(100),
  };
  const c = view.rodToImage({x: rod.x, y});
  const p = view.ballToTable(c);
  const end = view.rodToImage({x: rod.x, y: y + 100});
  const dx = (end.x - c.x) / distance(c, end);
  const dy = (end.y - c.y) / distance(c, end);
  const r = (view.pixelsPerMm(p) * table.ballDiameter) / 2;
  for (let j = Math.floor(c.y - 4 * r); j < c.y + 4 * r; j++) {
    for (let i = Math.floor(c.x - 4 * r); i < c.x + 4 * r; i++) {
      const x = (i + 0.5 - c.x) / r;
      const y = (j + 0.5 - c.y) / r;
      const across = y * dx - x * dy;
      const along = x * dx + y * dy;
      let v = 100;
      if (kind === 'stripe' && Math.abs(along) < 0.24) v = 205;
      if (kind === 'split' && Math.hypot(x, y) <= 1) v = 190;
      if (kind === 'shade' || kind === 'oneEdge') {
        if (Math.hypot(x, y) <= 1 && across > 0) v = 180;
        if (kind === 'shade' && Math.hypot(along, across + 1.1) < 0.52) v = 45;
      }
      if (Math.abs(across) < table.rodDiameter / table.ballDiameter) v = 230;
      const at = (j * width + i) * 4;
      frame.data.fill(v, at, at + 3);
    }
  }
  return {frame, p};
}

describe('shaft occlusion', () => {
  it('finds two caps or a cap and cast shadow even as the nearest foot changes', () => {
    for (const view of [overhead, angled]) {
      const tracker = new ShaftBall(table, view);
      const {frame, p} = scene(view, 'shade');
      tracker.observe({...p, y: p.y - 10}, 1);
      expect(distance(tracker.estimate(frame, [row], 1.04)!, p)).toBeLessThan(12);
      const next = {...row, figures: row.figures.map((y) => y - 100)};
      const split = scene(view, 'split');
      expect(distance(tracker.estimate(split.frame, [next], 1.08)!, p)).toBeLessThan(12);
    }
  });

  it('requires both rims to pick up a pass arriving from beyond one radius', () => {
    const tracker = new ShaftBall(table, overhead);
    const {frame, p} = scene(overhead, 'split');
    tracker.observe({...p, x: p.x - table.ballDiameter * 0.8}, 1);
    expect(tracker.estimate(scene(overhead, 'shade').frame, [row], 1.02)).toBeNull();
    expect(tracker.estimate(frame, [row], 1.04)).toBeTruthy();
    expect(tracker.visibleAt(1.04)).toBe(true);
    tracker.estimate(scene(overhead, 'reflection').frame, [row], 1.06);
    expect(tracker.visibleAt(1.06)).toBe(false);
    tracker.reset();
    expect(tracker.visibleAt(1.04)).toBe(false);
  });

  it('rejects glare, isolated edges, field markings and unseeded or stale detections', () => {
    const tracker = new ShaftBall(table, overhead);
    const {frame, p} = scene(overhead, 'split');
    expect(tracker.estimate(frame, [row], 1)).toBeNull();
    tracker.observe(p, 1);
    for (const kind of ['reflection', 'stripe', 'oneEdge'] as const) {
      expect(tracker.estimate(scene(overhead, kind).frame, [row], 1.05)).toBeNull();
    }
    expect(tracker.estimate(frame, [row], 1.5)).toBeNull();
    tracker.observe(p, 2);
    tracker.reset();
    expect(tracker.estimate(frame, [row], 2.01)).toBeNull();
  });

  it('allows only brief occlusion by the same visible foot, ending on release or timeout', () => {
    const tracker = new ShaftBall(table, overhead);
    const {frame, p} = scene(overhead, 'split');
    const hidden = scene(overhead, 'reflection').frame;
    tracker.observe(p, 1);
    const seen = tracker.estimate(frame, [row], 1.05)!;
    const shifted = {...row, figures: row.figures.map((y) => y + 9)};
    expect(tracker.estimate(hidden, [shifted], 1.1)?.y).toBeCloseTo(seen.y + 9);
    expect(tracker.estimate(hidden, [{...shifted, raised: true}], 1.12)).toBeNull();
    expect(tracker.estimate(hidden, [shifted], 1.16)).toBeNull();
    expect(tracker.estimate(frame, [row], 1.2)).toBeTruthy();
    expect(tracker.estimate(hidden, [row], 2.8)).toBeNull();
    tracker.observe(p, 3);
    for (let t = 3.1; t < 9; t += 0.2) expect(tracker.estimate(frame, [row], t)).toBeTruthy();
    expect(tracker.estimate(frame, [row], 9.1)).toBeNull();
  });
});
