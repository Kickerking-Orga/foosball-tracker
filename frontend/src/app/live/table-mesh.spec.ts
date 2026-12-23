import {describe, expect, it} from 'vitest';
import {
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Raycaster,
  Triangle,
  Vector3,
} from 'three';
import {tableCorners} from '../vision/calibration';
import {TableProjection} from '../vision/frame-analyzer';
import type {FigureShape} from '../vision/table';
import {OccludedBall} from '../vision/occluded-ball';
import {LEONHART_PRO_TOURNAMENT as table} from '../vision/leonhart';
import {tableForStyle} from '../vision/active-table';
import {cabinetBounds, Camera} from './simulator-camera';
import {playerBody} from './player-figure';
import {cabinet, playingRod, sidePanel} from './table-mesh';
import {TABLE_STYLES, type TableStyle} from './table-styles';
import {syncCamera} from './three-table';

describe('three-dimensional table model', () => {
  it('leaves real bores below the top rail at all eight rod axes', () => {
    const wall = new Mesh(
      sidePanel(table, table.cabinet.wallThickness),
      new MeshBasicMaterial({side: DoubleSide}),
    );
    const hits = (x: number, z: number) =>
      new Raycaster(new Vector3(x, 10, z), new Vector3(0, -1, 0)).intersectObject(wall);
    for (const rod of table.rods) {
      expect(hits(rod.x, table.rodHeight)).toHaveLength(0);
      expect(hits(rod.x + table.rodDiameter * 0.5, table.rodHeight)).toHaveLength(0);
      expect(hits(rod.x, table.rodHeight + table.rodDiameter).length).toBeGreaterThan(0);
      expect(hits(rod.x, table.cabinet.wallHeight - 1).length).toBeGreaterThan(0);
    }
  });

  it.each(Object.keys(TABLE_STYLES) as TableStyle[])(
    'keeps the %s goal and bearings open and the foot to scale',
    (style) => {
      const table = tableForStyle(style);
      const material = new MeshBasicMaterial({side: DoubleSide});
      const m = {
        glazing: material,
        accent: material,
        wood: material,
        trim: material,
        liner: material,
        team: {home: material, away: material},
        steel: material,
        rubber: material,
        dark: material,
        goal: material,
      };
      const model = cabinet(table, m, style);
      for (const rod of table.rods) {
        const alongRod = new Raycaster(
          new Vector3(rod.x, -80, table.rodHeight),
          new Vector3(0, 1, 0),
        );
        expect(alongRod.intersectObject(model)).toHaveLength(0);
      }
      const slot = new Raycaster(
        new Vector3(table.length * 0.22, -80, -table.cabinet.frontDepth * 0.45),
        new Vector3(0, 1, 0),
      );
      const front = slot.intersectObject(model)[0]!.point.y;
      if (style === 'ullrich') expect(front).toBeGreaterThan(-2);
      else expect(front).toBeLessThan(-table.cabinet.wallThickness + 1);
      const ray = new Raycaster(
        new Vector3(80, table.width / 2, table.ballDiameter / 2),
        new Vector3(-1, 0, 0),
      );
      const hits = ray.intersectObject(model);
      expect(hits[0]!.point.x).toBeLessThan(-table.ballDiameter);
      const body = playerBody(table.figure, style);
      const vertices = body.getAttribute('position');
      const toe = [];
      for (let i = 0; i < vertices.count; i++) {
        if (vertices.getZ(i) <= -table.figure.pivotToFoot + 2) toe.push(vertices.getY(i));
      }
      expect(Math.max(...toe) - Math.min(...toe)).toBeCloseTo(table.figure.footWidth);
      body.computeBoundingBox();
      expect(body.boundingBox!.max.z).toBeCloseTo(table.figure.headAbovePivot);
      const rod = playingRod(table, table.rods[3]!, m, material, style);
      const shape = rod.children[0] as Mesh;
      shape.geometry.computeBoundingBox();
      const bounds = shape.geometry.boundingBox!;
      expect(bounds.min.z).toBeCloseTo(-table.figure.pivotToFoot);
      expect(bounds.max.z).toBeCloseTo(table.figure.headAbovePivot);
      expect(bounds.max.y - bounds.min.y).toBeCloseTo(table.rods[3]!.length, 0);
    },
  );

  it('gives every make its own figure', () => {
    /** Width of the figure across the table within 1.5 mm of a height above the rod. */
    const width = (style: TableStyle, at: (figure: FigureShape) => number) => {
      const {figure} = tableForStyle(style);
      const position = playerBody(figure, style).getAttribute('position');
      let widest = 0;
      for (let i = 0; i < position.count; i++) {
        if (Math.abs(position.getZ(i) - at(figure)) < 1.5)
          widest = Math.max(widest, 2 * Math.abs(position.getY(i)));
      }
      return widest;
    };
    const head = (style: TableStyle) => width(style, (f) => f.headAbovePivot * 0.73);
    expect(head('garlando')).toBeLessThan(20);
    expect(head('bonzini')).toBeLessThan(20);
    expect(head('leonhart')).toBeGreaterThan(27);
    const {figure} = tableForStyle('bonzini');
    expect(figure.headAbovePivot + figure.pivotToFoot).toBe(126);
    expect(tableForStyle('tornado').figure.headAbovePivot + 72).toBe(107);
    for (const style of Object.keys(TABLE_STYLES) as TableStyle[]) {
      const table = tableForStyle(style);
      expect(table.figure.pivotToFoot).toBeLessThan(table.rodHeight);
      // Neighbouring figures and the walls leave room for the shoulders at both stops.
      for (const rod of table.rods) {
        expect(rod.figures[0]! - rod.travel).toBeGreaterThanOrEqual(table.figure.chestWidth / 2);
        expect(rod.travel).toBeGreaterThan(0);
      }
    }
  });

  it('touches the ball with the rounded toe at the measured pin angle from either side', () => {
    const corners = tableCorners(table).map((p) => ({
      x: p.x / table.length,
      y: p.y / table.width,
    }));
    const detector = new OccludedBall(table, new TableProjection(table, {corners}, 720, 480));
    for (const [index, dx] of [
      [2, -40],
      [5, 40],
    ]) {
      const rod = table.rods[index]!;
      const position = {x: rod.x + dx, y: rod.figures[1]!};
      const held = detector.holding(
        position,
        [{rod, figures: rod.figures, seen: [true, true, true]}],
        1,
      )!;
      const radius = table.ballDiameter / 2;
      const center = new Vector3(dx, 0, radius - table.rodHeight);
      const body = playerBody(table.figure)
        .rotateY((held.tilt * Math.PI) / 2)
        .toNonIndexed();
      const mesh = body.getAttribute('position');
      const triangle = new Triangle();
      const near = new Vector3();
      let separation = Infinity;
      for (let i = 0; i < mesh.count; i += 3) {
        triangle.setFromAttributeAndIndices(mesh, i, i + 1, i + 2);
        triangle.closestPointToPoint(center, near);
        separation = Math.min(separation, near.distanceTo(center) - radius);
      }
      // The rectangular detector model allows for the small bevel on the plastic sole.
      expect(Math.abs(separation)).toBeLessThan(2);
    }
  });

  it('projects the same field, rod and ball points as the vision pipeline', () => {
    const w = 1280,
      h = 720;
    const lens = new PerspectiveCamera();
    const target = {x: table.length / 2, y: table.width / 2, z: 0};
    for (const [azimuth, elevation, zoom] of [
      [90, 90, 1],
      [0, 65, 1],
      [249, 28, 2.1],
    ]) {
      const camera = new Camera(w, h, target, {azimuth, elevation, zoom}, cabinetBounds(table));
      syncCamera(camera, lens, w, h);
      for (const z of [0, table.rodHeight, table.ballDiameter / 2]) {
        const v = new Vector3(950, 100, z);
        const p = camera.project(v);
        v.project(lens);
        expect(((v.x + 1) * w) / 2).toBeCloseTo(p.x, 6);
        expect(((1 - v.y) * h) / 2).toBeCloseTo(p.y, 6);
      }
    }
  });
});
