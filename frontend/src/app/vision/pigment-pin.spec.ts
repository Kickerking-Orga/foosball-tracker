import {describe, expect, it} from 'vitest';
import {TORNADO as table} from './active-table';
import {rodEndPoints} from './calibration';
import type {FrameData} from './color';
import type {RodObservation} from './figure-detector';
import {TableProjection} from './frame-analyzer';
import {contactPoint, PigmentPin} from './pigment-pin';

const colors = {home: {r: 0, g: 50, b: 210}, away: {r: 220, g: 175, b: 10}};
const corners = [
  {x: 0.1, y: 0},
  {x: 0.95, y: 0},
  {x: 0.95, y: 1},
  {x: 0.1, y: 1},
];
// A low camera projects the shaft over the ball.
const view = new TableProjection(
  table,
  {
    corners,
    rodEnds: rodEndPoints(table).map((p) => ({
      x: 0.1 + (0.85 * p.x) / table.length - 0.036,
      y: p.y / table.width,
    })),
  },
  610,
  340,
);
const rod = table.rods[2]!;
const row: RodObservation = {rod, figures: rod.figures, seen: [true, true, true]};
const centre = row.figures[1]!;

function image(): FrameData {
  return {
    width: view.width,
    height: view.height,
    data: new Uint8ClampedArray(view.width * view.height * 4).fill(140),
  };
}

function mark(frame: FrameData, x: number, y: number, color: number[]) {
  const p = view.ballToImage({x, y});
  for (let v = Math.round(p.y) - 8; v <= Math.round(p.y) + 8; v++) {
    for (let u = Math.round(p.x) - 7; u <= Math.round(p.x) + 7; u++) {
      frame.data.set(color, 4 * (v * view.width + u));
    }
  }
}

function seeded() {
  const pin = new PigmentPin(table, view);
  pin.measured(image(), [row], colors, {x: rod.x - 23, y: centre}, 0);
  return pin;
}

describe('pigmented ball at a foot', () => {
  it('requires a prior approach and a shadow distinct from the rest of the rod', () => {
    const frame = image();
    mark(frame, rod.x - 27, centre, [20, 20, 20]);
    expect(new PigmentPin(table, view).hidden(frame, [row], 0.03, [])).toBeNull();
    const pin = seeded();
    for (let i = 1; i <= 200; i++) {
      const p = pin.hidden(frame, [row], i / 50, []);
      expect(p?.x).toBeLessThan(rod.x);
      expect(p?.y).toBe(centre);
      expect(pin.holding(p!)?.rod).toBe(rod.index);
    }
    for (const y of row.figures) mark(frame, rod.x - 27, y, [20, 20, 20]);
    expect(pin.hidden(frame, [row], 4.22, [])).toBeNull();
  });
  it('retains a lighter shadow after confirmation but cannot acquire one on its own', () => {
    const frame = image();
    const pin = seeded();
    mark(frame, rod.x - 27, centre, [40, 40, 40]);
    expect(pin.hidden(frame, [row], 0.02, [])?.y).toBe(centre);
    mark(frame, rod.x - 27, centre, [75, 75, 75]);
    expect(seeded().hidden(frame, [row], 0.03, [])).toBeNull();
    for (const time of [0.08, 0.2, 0.4]) {
      expect(pin.hidden(frame, [row], time, [])?.y).toBe(centre);
    }
    for (const y of row.figures) mark(frame, rod.x - 27, y, [85, 85, 85]);
    expect(pin.hidden(frame, [row], 0.58, [])).toBeNull();
  });
  it('keeps the shadow in place during a feint, releases on flight and clears at a cut', () => {
    const frame = image();
    mark(frame, rod.x - 27, centre, [20, 20, 20]);
    const pin = seeded();
    expect(pin.hidden(frame, [row], 0.05, [])?.y).toBe(centre);
    const displaced = {...row, figures: row.figures.map((y) => y + 45)};
    const atRest = pin.hidden(frame, [displaced], 0.08, []);
    expect(atRest?.y).toBe(centre);
    expect(pin.holding(atRest!)).toBeUndefined();
    expect(
      pin.hidden(image(), [row], 0.09, [{x: rod.x - 200, y: centre, coverage: 0.25}]),
    ).not.toBeNull();
    expect(pin.hidden(image(), [row], 0.1, [{x: rod.x - 200, y: centre}])).toBeNull();
    expect(pin.hidden(frame, [row], 0.12, [])).toBeNull();
    const other = seeded();
    other.reset();
    expect(other.hidden(frame, [row], 0.12, [])).toBeNull();
  });
  it('can confirm a previously measured red ball under a very dark foot', () => {
    const pin = new PigmentPin(table, view, {r: 160, g: 100, b: 75});
    const dark = image();
    for (const y of row.figures) mark(dark, rod.x - 27, y, [20, 20, 20]);
    mark(dark, rod.x - 42, centre, [85, 55, 47]);
    expect(pin.hidden(dark, [row], 0.01, [])).toBeNull();
    pin.measured(image(), [row], colors, {x: rod.x - 23, y: centre}, 0.02);
    expect(pin.hidden(dark, [row], 0.04, [])?.y).toBe(centre);
    expect(pin.hidden(image(), [row], 0.24, [])).toBeNull();
  });

  it('identifies the foot by team and solves a partial turn without altering the measured ball', () => {
    const pin = new PigmentPin(table, view);
    const frame = image();
    const p = {x: rod.x - 84, y: centre};
    mark(frame, p.x + 20, p.y, [220, 175, 10]);
    const hold = pin.measured(frame, [{...row, raised: true, raisedForward: true}], colors, p, 1);
    expect(hold?.rod).toBe(rod.index);
    expect(hold?.tilt).toBeGreaterThan(0.45);
    expect(hold?.tilt).toBeLessThan(0.65);
    expect(contactPoint(table, p, rod.index).x).toBeGreaterThan(p.x);
    expect(p.x).toBe(rod.x - 84);
    expect(pin.measured(image(), [row], colors, p, 1.05)?.rod).toBe(rod.index);
    expect(pin.measured(image(), [row], colors, p, 1.3)).toBeUndefined();
  });
});
