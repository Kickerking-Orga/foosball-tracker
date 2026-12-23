import {describe, expect, it, vi} from 'vitest';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {GARLANDO, TORNADO, TABLE, tableForStyle} from '../vision/active-table';
import {rodEndPoints, tableCorners} from '../vision/calibration';
import {FrameAnalyzer, type FrameResult} from '../vision/frame-analyzer';
import {floorCorners} from '../vision/rod-calibration';
import {shotCrossing} from '../vision/shot-detector';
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

  describe('with the foot of the near wall hidden from the camera', () => {
    const w = 480,
      h = 270;
    const target = {x: TORNADO.length / 2, y: TORNADO.width / 2, z: 0};
    const view = {azimuth: 182, elevation: 45, zoom: 1, distance: 2600};
    const camera = new Camera(w, h, target, view, cabinetBounds(TORNADO));
    const image = (point: {x: number; y: number}, z = 0) => {
      const p = camera.project({...point, z});
      return {x: p.x / w, y: p.y / h};
    };
    const floor = tableCorners(TORNADO).map((p) => image(p));
    // The green ends 40 mm early in front of the wall next to the camera.
    const markedAt = (inset: number) =>
      tableCorners(TORNADO).map((p) => image({...p, x: Math.min(p.x, TORNADO.length - inset)}));
    const marked = markedAt(40);
    const rodEnds = rodEndPoints(TORNADO).map((p) => image(p, TORNADO.rodHeight));
    const error = (a: {x: number; y: number}[], b: {x: number; y: number}[]) =>
      Math.max(...a.map((p, i) => Math.hypot((p.x - b[i]!.x) * w, (p.y - b[i]!.y) * h)));

    it('takes the floor from the rods only if the visible far edge confirms them', () => {
      expect(error(marked, floor)).toBeGreaterThan(5);
      expect(error(floorCorners(TORNADO, marked, rodEnds, w / h), floor)).toBeLessThan(1);
      expect(floorCorners(TORNADO, marked, undefined, w / h)).toEqual(marked);
      const shifted = rodEnds.map((p) => ({x: p.x, y: p.y + 0.04}));
      expect(floorCorners(TORNADO, marked, shifted, w / h)).toEqual(marked);
      // From here the wall covers about 90 mm. A wider gap means a table of another length.
      expect(floorCorners(TORNADO, markedAt(130), rodEnds, w / h)).toEqual(markedAt(130));
      const aligned = sourceView(TORNADO, {corners: marked, rodEnds}, w / h);
      expect(aligned.elevation).toBeCloseTo(view.elevation, 0);
      expect(aligned.distance! / view.distance).toBeCloseTo(1, 1);
    });

    it('also corrects both near edges seen across a corner of the table', () => {
      const across = new Camera(w, h, target, {...view, azimuth: 45}, cabinetBounds(TORNADO));
      const from = (point: {x: number; y: number}, z = 0) => {
        const p = across.project({...point, z});
        return {x: p.x / w, y: p.y / h};
      };
      const corners = tableCorners(TORNADO);
      const ends = rodEndPoints(TORNADO).map((p) => from(p, TORNADO.rodHeight));
      const early = corners.map((p) => from({x: Math.max(p.x, 40), y: Math.max(p.y, 60)}));
      const real = corners.map((p) => from(p));
      expect(error(early, real)).toBeGreaterThan(10);
      expect(error(floorCorners(TORNADO, early, ends, w / h), real)).toBeLessThan(1);
      // The far edges are visible. Ending early there, the field does not fit the rods.
      const short = corners.map((p) =>
        from({x: Math.max(p.x, 40), y: Math.min(Math.max(p.y, 60), TORNADO.width - 80)}),
      );
      expect(floorCorners(TORNADO, short, ends, w / h)).toEqual(short);
    });

    it('leaves an exact calibration alone, even with another optical centre', () => {
      const [W, H] = [960, 720];
      const off = new Camera(
        W,
        H,
        target,
        {azimuth: 155, elevation: 30, zoom: 1, distance: 1400},
        cabinetBounds(TORNADO),
      );
      const from = (point: {x: number; y: number}, z = 0) => {
        const p = off.project({...point, z});
        return {x: p.x / W, y: p.y / H};
      };
      const real = tableCorners(TORNADO).map((p) => from(p));
      const ends = rodEndPoints(TORNADO).map((p) => from(p, TORNADO.rodHeight));
      expect(floorCorners(TORNADO, real, ends, W / H)).toEqual(real);
      // Nor does an error of half a pixel at any corner make it look incomplete.
      for (let i = 0; i < 4; i++) {
        const near = real.map((p, k) => (k === i ? {x: p.x - 0.5 / W, y: p.y + 0.5 / H} : p));
        expect(floorCorners(TORNADO, near, ends, W / H)).toEqual(near);
      }
    });

    describe('seen from the side', () => {
      const side = new Camera(w, h, target, {...view, azimuth: 90}, cabinetBounds(TORNADO));
      const from = (point: {x: number; y: number}, z = 0) => {
        const p = side.project({...point, z});
        return {x: p.x / w, y: p.y / h};
      };
      const radius = TORNADO.ballDiameter / 2;
      const empty = new Uint8ClampedArray(w * h * 4);
      for (let k = 0; k < empty.length; k += 4) empty.set([89, 147, 101, 255], k);
      /** Plays a ball lying still for 18 frames; `inset` mm of the near edge are hidden. */
      const play = (inset: number, path: (frames: number) => {x: number; y: number}) => {
        const analyzer = new FrameAnalyzer(
          TORNADO,
          {
            corners: tableCorners(TORNADO).map((p) => from({...p, y: Math.max(p.y, inset)})),
            rodEnds: rodEndPoints(TORNADO).map((p) => from(p, TORNADO.rodHeight)),
            ballColor: {r: 187, g: 106, b: 85},
            homeColor: {r: 28, g: 28, b: 30},
            awayColor: {r: 243, g: 177, b: 18},
          },
          w,
          h,
        );
        return Array.from({length: 80}, (_, i) => {
          const ball = path(Math.max(0, i - 18));
          const at = from(ball, radius);
          const size = side.scaleAt({...ball, z: radius}) * radius;
          const data = empty.slice();
          const [left, top] = [at.x * w, at.y * h];
          if (ball.x <= TORNADO.length - radius)
            for (let v = Math.floor(top - size); v <= top + size; v++)
              for (let u = Math.floor(left - size); u <= left + size; u++)
                if (Math.hypot(u + 0.5 - left, v + 0.5 - top) <= size)
                  data.set([187, 106, 85, 255], 4 * (v * w + u));
          return analyzer.process({width: w, height: h, data}, i / 120);
        });
      };

      it.each([
        [265, true],
        [480, false],
      ])('judges a shot at y = %i the same with and without a hidden side edge', (y, scores) => {
        const judge = (inset: number) => {
          const results = play(inset, (frames) => ({x: 880 + frames * 29, y}));
          return {
            open: results[18]!.straightOpen,
            goal: results.find((result) => result.goal)?.goal ?? null,
          };
        };
        const verdict = {open: scores, goal: scores ? 'home' : null};
        expect(judge(0)).toEqual(verdict);
        expect(judge(85)).toEqual(verdict);
      });

      it('shows the same speed and shot line with a hidden side edge', () => {
        const [open, hidden] = [0, 85].map((inset) =>
          play(inset, (frames) => ({x: 880 + frames * 29, y: 330 + frames * 2.726})),
        );
        const line = (results: FrameResult[]) => results.find((r) => r.event)!.event!.style?.line;
        expect(line(open!)).toBe('straight');
        expect(line(hidden!)).toBe('straight');
        const speed = (inset: number) => {
          const rolling = play(inset, (frames) => ({x: 700, y: 160 + frames * 12}));
          return rolling.slice(30, 50).reduce((sum, result) => sum + result.speed, 0) / 20;
        };
        expect(speed(85) / speed(0)).toBeCloseTo(1, 1);
      });

      it('measures direction and speed of a bank shot the same with a hidden side edge', () => {
        const wall = TORNADO.width - radius;
        const shot = (inset: number) =>
          play(inset, (frames) => ({
            x: 880 + frames * 25,
            y: wall - Math.abs(450 + frames * 40 - wall),
          })).find((result) => result.event)!.event!;
        const [open, hidden] = [shot(0), shot(85)];
        expect(hidden.speedKmh / open.speedKmh).toBeCloseTo(1, 1);
        const angle = (event: typeof open) => Math.atan2(event.heading!.y, event.heading!.x);
        expect(angle(hidden)).toBeCloseTo(angle(open), 2);
        expect(shotCrossing(TORNADO, hidden)! - shotCrossing(TORNADO, open)!).toBeCloseTo(0, 0);
      });
    });

    it('reports a ball in front of that wall where it lies on the table', () => {
      const ball = {x: TORNADO.length - 90, y: 520};
      const at = image(ball, TORNADO.ballDiameter / 2);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const inside = Math.hypot((i % w) + 0.5 - at.x * w, Math.floor(i / w) + 0.5 - at.y * h) < 4.4;
        data.set(inside ? [187, 106, 85, 255] : [89, 147, 101, 255], 4 * i);
      }
      const calibration = {corners: marked, rodEnds, ballColor: {r: 187, g: 106, b: 85}};
      const analyzer = new FrameAnalyzer(TORNADO, calibration, w, h);
      let found: {x: number; y: number} | null = null;
      for (let i = 0; i < 10; i++)
        found = analyzer.process({width: w, height: h, data}, i / 30).ball;
      expect(Math.hypot(found!.x - ball.x, found!.y - ball.y)).toBeLessThan(6);
    });
  });

  it.each([
    ['holds a ball in front of', 0, 5],
    ['does not hold a ball beside', 24, undefined],
  ])('%s a foot', (_, aside, held) => {
    const [w, h] = [720, 540];
    const target = {x: TORNADO.length / 2, y: TORNADO.width / 2, z: 0};
    const view = {azimuth: 90, elevation: 60, zoom: 1, distance: 2600};
    const camera = new Camera(w, h, target, view, cabinetBounds(TORNADO));
    const from = (point: {x: number; y: number}, z = 0) => {
      const p = camera.project({...point, z});
      return {x: p.x / w, y: p.y / h};
    };
    const analyzer = new FrameAnalyzer(
      TORNADO,
      {
        corners: tableCorners(TORNADO).map((p) => from(p)),
        rodEnds: rodEndPoints(TORNADO).map((p) => from(p, TORNADO.rodHeight)),
        ballColor: {r: 187, g: 106, b: 85},
        homeColor: {r: 28, g: 28, b: 30},
        awayColor: {r: 243, g: 177, b: 18},
      },
      w,
      h,
    );
    // Only the ball is drawn, the rods stand at a known angle.
    const rods = TORNADO.rods.map((rod) => ({
      rod,
      figures: rod.figures,
      seen: rod.figures.map(() => true),
      raised: false,
      raisedForward: true,
      tilt: 0.1,
    }));
    vi.spyOn(analyzer['figures'], 'locate').mockImplementation(() => structuredClone(rods));
    const rod = TORNADO.rods[5]!;
    const ball = {x: rod.x + 30, y: rod.figures[1]! + aside, z: TORNADO.ballDiameter / 2};
    const at = camera.project(ball);
    const size = camera.scaleAt(ball) * ball.z;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const inside = Math.hypot((i % w) + 0.5 - at.x, Math.floor(i / w) + 0.5 - at.y) <= size;
      data.set(inside ? [187, 106, 85, 255] : [89, 147, 101, 255], 4 * i);
    }
    let holding: FrameResult['holding'];
    for (let i = 0; i < 20; i++)
      holding = analyzer.process({width: w, height: h, data}, i / 30).holding;
    expect(holding?.rod).toBe(held);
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
