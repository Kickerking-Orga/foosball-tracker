import {describe, expect, it} from 'vitest';
import {autoCalibrate, calibrateReading} from './auto-calibration';
import type {TableReading} from './ai-table';
import {rodEndPoints, tableCorners} from './calibration';
import {applyHomography, computeHomography, distance, type Point} from './geometry';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';
import {findRodEnds} from './rod-calibration';

/** An independently projected table with a shaded pitch, dark shafts and a hidden near goal. */
function scene(elevation: number, roll: number, broadcast = false) {
  const {length: L, width: W, rodHeight} = table;
  const width = 480,
    height = 360;
  const data = new Uint8ClampedArray(width * height * 4);
  const kits = broadcast
    ? {home: [32, 64, 195], away: [183, 42, 38]}
    : {home: [25, 25, 20], away: [145, 175, 82]};
  const corners = tableCorners(table);
  function project(p: Point, z = 0) {
    const x = p.x - L / 2,
      y = p.y - W / 2;
    const c = Math.cos(elevation),
      s = Math.sin(elevation);
    const scale = 390 / (1600 - x * c - z * s);
    const v = x * s - z * c;
    return {
      x: width / 2 + scale * (y * Math.cos(roll) - v * Math.sin(roll)),
      y: height / 2 + scale * (y * Math.sin(roll) + v * Math.cos(roll)),
    };
  }
  const floor = computeHomography(
    corners.map((p) => project(p)),
    corners,
  );
  const shafts = computeHomography(
    corners.map((p) => project(p, rodHeight)),
    corners,
  );
  for (let i = 0; i < width * height; i++) {
    const pt = {x: (i % width) + 0.5, y: Math.floor(i / width) + 0.5};
    const p = applyHomography(floor, pt);
    let rgb = [25, 20, 20];
    if (broadcast) {
      // A printed centre logo covers the centre seed. White margins are part
      // of the pitch, with another white surface just outside the seam.
      const side = Math.min(p.y, W - p.y);
      if (p.x >= 0 && p.x < L && side >= -34) {
        const shade = 58 + (94 * p.x) / L;
        rgb = [shade, shade + 54, shade + 7];
        if (side < 44) rgb = Math.abs(side) < 6 ? [131, 131, 131] : [240, 240, 240];
        if (Math.hypot(p.x - L / 2, p.y - W / 2) < 74) rgb = [196, 58, 50];
      }
    } else if (p.x >= 0 && p.x < L - 75 && p.y >= 0 && p.y < W) {
      const shade = 78 + (52 * p.x) / L;
      rgb = [shade, shade + 9, shade - 5];
      if (
        p.x < 6 ||
        p.y < 6 ||
        p.y > W - 6 ||
        Math.abs(Math.hypot(p.x - L / 2, p.y - W / 2) - 90) < 4
      ) {
        rgb = [200, 200, 200];
      }
    }
    const q = applyHomography(shafts, pt);
    const rod = table.rods.find((r) => Math.abs(q.x - r.x) < 22);
    if (rod && q.y > -100 && q.y < W + 100) {
      if (Math.abs(q.x - rod.x) < 8) rgb = [38, 38, 38];
      if (rod.figures.some((y) => Math.abs(y - q.y) < 18)) {
        rgb = kits[rod.team];
      }
    }
    data.set([...rgb, 255], 4 * i);
  }
  const normal = (p: Point) => ({x: p.x / width, y: p.y / height});
  return {
    frame: {data, width, height},
    corners: corners.map((p) => normal(project(p))),
    rodEnds: rodEndPoints(table).map((p) => normal(project(p, rodHeight))),
  };
}

describe('camera calibration on a shaded pitch', () => {
  it.each([
    [0.92, 0],
    [1.08, 1.5],
    [0.97, -1.34],
  ])('recovers the hidden end and shaft plane at elevation %f, roll %f', (elevation, roll) => {
    const {frame, corners, rodEnds} = scene(elevation, roll);
    const cal = autoCalibrate(frame, table)!;
    expect(cal).not.toBeNull();
    // A half-turn can swap the team names. The rods and colours must turn with the corners.
    const offset = distance(cal.corners[0]!, corners[0]!) < 0.02 ? 0 : 2;
    for (let i = 0; i < 4; i++) {
      const expected = (i + offset) % 4;
      expect(distance(cal.corners[i]!, corners[expected]!)).toBeLessThan(0.01);
      expect(distance(cal.rodEnds![i]!, rodEnds[expected]!)).toBeLessThan(0.01);
    }
    const dark = offset ? cal.awayColor : cal.homeColor;
    const green = offset ? cal.homeColor : cal.awayColor;
    expect(dark!.g).toBeLessThan(45);
    expect(green!.g).toBeGreaterThan(150);
  });
  it('does not fit an imaginary rod plane on a blank image', () => {
    const {frame, corners} = scene(0.95, 0);
    frame.data.fill(100);
    expect(findRodEnds(frame, table, corners)).toBeNull();
    expect(autoCalibrate(frame, table)).toBeNull();
  });
});

describe('broadcast calibration', () => {
  it.each([0, 1.48])('recovers the field outside the green print at roll %f', (roll) => {
    const {frame, corners, rodEnds} = scene(1.13, roll, true);
    const cal = autoCalibrate(frame, table)!;
    expect(cal).not.toBeNull();
    const offset = distance(cal.corners[0]!, corners[0]!) < 0.03 ? 0 : 2;
    for (let i = 0; i < 4; i++) {
      const expected = (i + offset) % 4;
      expect(distance(cal.corners[i]!, corners[expected]!)).toBeLessThan(0.03);
      expect(distance(cal.rodEnds![i]!, rodEnds[expected]!)).toBeLessThan(0.03);
    }
    const blue = offset ? cal.awayColor : cal.homeColor;
    const red = offset ? cal.homeColor : cal.awayColor;
    expect(blue!.b).toBeGreaterThan(150);
    expect(red!.r).toBeGreaterThan(150);
  });

  it('does not turn a lengthwise rod spacing error into wider lateral travel', () => {
    const {frame, corners, rodEnds} = scene(1.13, 0, true);
    // A different manufacturer's end rods are set farther in. The longitudinal
    // fit can absorb this, but copying its scale sideways moves every figure.
    const profile = {
      ...table,
      rods: table.rods.map((rod) => ({
        ...rod,
        x: table.length / 2 + (rod.x - table.length / 2) * 0.93,
      })),
    };
    const found = findRodEnds(frame, profile, corners)!;
    expect(found).not.toBeNull();
    found.forEach((point, i) => expect(distance(point, rodEnds[i]!)).toBeLessThan(0.01));
  });
});

describe('calibration from the points of a vision model', () => {
  /** What a model answers: the right table, but every point a few pixels off. */
  function reading(corners: Point[], rodEnds: Point[], shift = 0): TableReading {
    const off = [
      {x: 0.02, y: -0.015},
      {x: -0.02, y: 0.02},
      {x: 0.015, y: 0.02},
      {x: -0.015, y: -0.02},
    ];
    const seen = (points: Point[]) => {
      const [a, b, c, d] = points.map((p, i) => ({
        x: p.x + off[i]!.x + shift,
        y: p.y + off[i]!.y,
      })) as [Point, Point, Point, Point];
      // The scene shows the home goal at the top of the picture.
      const top = [a, b, c, d].sort((p, q) => p.y - q.y);
      const [tl, tr] = top.slice(0, 2).sort((p, q) => p.x - q.x) as [Point, Point];
      const [bl, br] = top.slice(2).sort((p, q) => p.x - q.x) as [Point, Point];
      return [tl, tr, br, bl] as [Point, Point, Point, Point];
    };
    return {
      brand: 'leonhart',
      field: seen(corners),
      rodEnds: seen(rodEnds),
      sideways: false,
      figures: null,
      ball: null,
    };
  }

  it('turns a rough reading into a precise calibration', () => {
    const {frame, corners, rodEnds} = scene(1.13, 0, true);
    const cal = calibrateReading(frame, table, reading(corners, rodEnds))!;
    expect(cal).not.toBeNull();
    const offset = distance(cal.corners[0]!, corners[0]!) < 0.03 ? 0 : 2;
    cal.rodEnds!.forEach((p, i) =>
      expect(distance(p, rodEnds[(i + offset) % 4]!)).toBeLessThan(0.015),
    );
    expect(cal.ballColor).toBeUndefined();
  });

  it('keeps the outline found without the model if the reading is far off', () => {
    const {frame, corners, rodEnds} = scene(1.13, 0, true);
    const cal = calibrateReading(frame, table, reading(corners, rodEnds, 0.12))!;
    expect(cal).toMatchObject({rodEnds: autoCalibrate(frame, table)!.rodEnds});
  });

  it('takes over the colour of a yellow ball but not of a white one or a figure', () => {
    const {frame, corners, rodEnds} = scene(1.13, 0, true);
    const seen = reading(corners, rodEnds);
    const at = (rgb: number[]) => {
      const [x, y] = [200, 180];
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++)
          frame.data.set(rgb, 4 * ((y + dy) * frame.width + x + dx));
      const ball = {x: (x + 0.5) / frame.width, y: (y + 0.5) / frame.height};
      return calibrateReading(frame, table, {...seen, ball})!.ballColor;
    };
    expect(at([220, 210, 80])).toEqual({r: 220, g: 210, b: 80});
    expect(at([240, 236, 195])).toBeUndefined();
    expect(at([183, 42, 38])).toBeUndefined();
  });
});
