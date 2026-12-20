import {describe, expect, it} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {tableCorners} from '../vision/calibration';
import {
  bumperSeat,
  cabinetBounds,
  Camera,
  figureBounds,
  shaft,
  sourceView,
  tilt,
} from './simulator-camera';

describe('simulator geometry', () => {
  it('fits the cabinet and picks the same ball from different viewpoints and formats', () => {
    const center = {x: table.length / 2, y: table.width / 2, z: 0};
    const ball = {x: 390, y: 110, z: table.ballDiameter / 2};
    const fit = cabinetBounds(table);
    for (const [azimuth, elevation, w, h] of [
      [0, 90, 840, 840],
      [90, 58, 1280, 720],
      [212, 36, 960, 720],
    ]) {
      const camera = new Camera(w, h, center, {azimuth, elevation, zoom: 1}, fit);
      const corners = tableCorners(table).map((point) => {
        const p = camera.project({...point, z: 0});
        return {x: p.x / w, y: p.y / h};
      });
      const aligned = sourceView(table, {corners}, w / h);
      expect(Math.sin(((aligned.azimuth - azimuth) * Math.PI) / 360)).toBeCloseTo(0);
      expect(aligned.elevation).toBeCloseTo(elevation);
      for (const corner of fit) {
        const p = camera.project(corner);
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(w);
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThan(h);
      }
      const p = camera.project(ball);
      const picked = camera.unproject(p.x, p.y, ball.z);
      expect(picked.x).toBeCloseTo(ball.x);
      expect(picked.y).toBeCloseTo(ball.y);
    }
  });

  it('places the goalkeeper stops at the bearings on either limit of travel', () => {
    for (const rod of table.rods.filter((r) => r.role === 'goalie')) {
      expect(bumperSeat(table, rod, -1) - rod.travel - 17).toBeCloseTo(5);
      expect(bumperSeat(table, rod, 1) + rod.travel + 17).toBeCloseTo(table.width - 5);
    }
  });

  it('preserves rod length and far-end overhang at the handle stop for both teams', () => {
    for (const rod of table.rods) {
      const direction = rod.team === 'home' ? -1 : 1;
      const [far, handle] = shaft(table, rod, direction * rod.travel);
      const wall =
        direction === -1 ? table.width + table.cabinet.wallThickness : -table.cabinet.wallThickness;
      expect(Math.abs(handle.y - far.y)).toBeCloseTo(rod.length);
      expect(Math.abs(far.y - wall)).toBeCloseTo(table.cabinet.farEndOverhang);
    }
  });

  it('turns the same foot forward or backward about its actual rod axis', () => {
    const rod = table.rods[3]!;
    const forward = figureBounds(table, rod, 340, tilt(rod, true, true));
    const backward = figureBounds(table, rod, 340, tilt(rod, true, false));
    expect(forward[1].x - rod.x).toBeCloseTo(table.figure.pivotToFoot);
    expect(rod.x - backward[0].x).toBeCloseTo(table.figure.pivotToFoot);
    expect(forward[0].z).toBeGreaterThan(table.ballDiameter);
    expect(tilt(table.rods[4]!, true, true)).toBe(-tilt(rod, true, true));
  });
});
