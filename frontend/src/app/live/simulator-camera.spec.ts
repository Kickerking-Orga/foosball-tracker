import {describe, expect, it} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {GARLANDO, TORNADO, TABLE, tableForStyle} from '../vision/active-table';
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
  it('uses the selected geometry for both the playing field and the rods', () => {
    expect(tableForStyle('leonhart')).toBe(TABLE);
    expect(tableForStyle('classic')).toBe(TABLE);
    expect(tableForStyle('garlando')).toBe(GARLANDO);
    expect(tableForStyle('tornado')).toBe(TORNADO);
    expect(GARLANDO.rods.map((r) => r.figures.length)).toEqual([1, 2, 3, 5, 5, 3, 2, 1]);
    expect(TORNADO.rods.map((r) => r.figures.length)).toEqual([3, 2, 3, 5, 5, 3, 2, 3]);
    expect(TORNADO.markings.filter((m) => m.kind === 'dot')).toHaveLength(14);
    expect(TORNADO.markings.some((m) => m.kind === 'circle')).toBe(false);
    expect(GARLANDO.markings.some((m) => m.kind === 'circle')).toBe(true);
  });

  it.each([GARLANDO, TORNADO])(
    'keeps the grips and bumpers clear at both stops on $name',
    (profile) => {
      const {
        width: W,
        cabinet: {wallThickness, handleLength},
      } = profile;
      for (const rod of profile.rods) {
        const reversed = profile.rods[7 - rod.index]!;
        expect(reversed.x).toBeCloseTo(profile.length - rod.x);
        expect(rod.figures).toEqual(reversed.figures);
        for (const side of [-1, 1]) {
          const [far, grip] = shaft(profile, rod, side * rod.travel);
          const outer = W / 2 + wallThickness;
          expect(Math.abs(grip.y - W / 2) - handleLength).toBeGreaterThan(outer + 7);
          expect(Math.abs(far.y - W / 2)).toBeGreaterThan(outer + 7);
          const bumper = bumperSeat(profile, rod, side) + side * (rod.travel + 17);
          expect(Math.abs(bumper - W / 2)).toBeLessThanOrEqual(W / 2 - 5);
        }
      }
    },
  );

  it('recovers the perspective of a distant video camera from the field corners', () => {
    const w = 1280,
      h = 720;
    const target = {x: TORNADO.length / 2, y: TORNADO.width / 2, z: 0};
    const fit = cabinetBounds(TORNADO);
    const camera = new Camera(
      w,
      h,
      target,
      {azimuth: 182, elevation: 41, zoom: 1, distance: 3120},
      fit,
    );
    const corners = tableCorners(TORNADO).map((point) => {
      const p = camera.project({...point, z: 0});
      return {x: p.x / w, y: p.y / h};
    });
    const view = sourceView(TORNADO, {corners}, w / h);
    expect(view.distance).toBeCloseTo(3120);
    const aligned = new Camera(w, h, target, view, fit);
    for (const p of fit) {
      expect(aligned.project(p).x).toBeCloseTo(camera.project(p).x);
      expect(aligned.project(p).y).toBeCloseTo(camera.project(p).y);
    }
  });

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
