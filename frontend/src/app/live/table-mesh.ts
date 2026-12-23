import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Material,
  Mesh,
  Path,
  PlaneGeometry,
  Shape,
  TorusGeometry,
  Vector2,
} from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {Rod, TableProfile, Team} from '../vision/table';
import {CHEST_DEPTH, playerParts} from './player-figure';
import {bumperSeat, counterDepth, recessedGoal, shaft} from './simulator-camera';
import {DEFAULT_TABLE_STYLE, type TableStyle} from './table-styles';

export interface Materials {
  glazing: Material;
  accent: Material;
  wood: Material;
  trim: Material;
  liner: Material;
  steel: Material;
  rubber: Material;
  dark: Material;
  goal: Material;
  team: Record<Team, Material>;
}

/** Model coordinates are the same millimetres used by the detector and collision model.
 * Combine parts sharing a rigid transform and finish into one draw call per material. */
class Parts {
  private readonly pieces = new Map<Material, BufferGeometry[]>();

  add(material: Material, geometry: BufferGeometry, x: number, y: number, z: number) {
    const group = this.pieces.get(material) ?? [];
    group.push(geometry.translate(x, y, z));
    this.pieces.set(material, group);
  }

  box(
    material: Material,
    x: number,
    y: number,
    z: number,
    l: number,
    w: number,
    h: number,
    bevel = 0,
  ) {
    this.add(
      material,
      bevel ? new RoundedBoxGeometry(l, w, h, 1, bevel) : new BoxGeometry(l, w, h),
      x,
      y,
      z,
    );
  }

  cylinder(material: Material, x: number, y: number, z: number, radius: number, length: number) {
    this.add(material, new CylinderGeometry(radius, radius, length, 20), x, y, z);
  }

  group(name: string) {
    const group = new Group();
    group.name = name;
    for (const [material, pieces] of this.pieces) {
      const combined = mergeGeometries(pieces.map((g) => (g.index ? g.toNonIndexed() : g)));
      group.add(new Mesh(combined, material));
    }
    return group;
  }
}

/** Side elevation with true bores through the wooden board and its inner laminate. */
export function sidePanel(
  profile: TableProfile,
  thickness: number,
  style: TableStyle = DEFAULT_TABLE_STYLE,
): BufferGeometry {
  const {
    length: L,
    cabinet: {goalBoxDepth: d, frontDepth: D, wallHeight: H},
  } = profile;
  const shape = new Shape();
  shape.moveTo(-d, -D);
  shape.lineTo(L + d, -D);
  shape.lineTo(L + d, H);
  shape.lineTo(-d, H);
  shape.closePath();
  for (const rod of profile.rods) {
    const bore = new Path();
    bore.absarc(rod.x, profile.rodHeight, profile.rodDiameter * 0.7, 0, Math.PI * 2, true);
    shape.holes.push(bore);
  }
  if (style === 'ullrich') {
    // Two rounded ball-return openings per side. These stay below the playing surface.
    for (const x of [L * 0.22, L * 0.78]) {
      const port = new Path();
      const z = -D * 0.45,
        r = D * 0.16,
        half = L * 0.046;
      port.absarc(x - half, z, r, Math.PI / 2, Math.PI * 1.5, false);
      port.absarc(x + half, z, r, -Math.PI / 2, Math.PI / 2, false);
      port.closePath();
      shape.holes.push(port);
    }
  }
  const panel = new ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 12,
  });
  panel.rotateX(Math.PI / 2);
  const position = panel.getAttribute('position'),
    uv = panel.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, (position.getX(i) + d) / (L + 2 * d), (position.getZ(i) + D) / (H + D));
  }
  return panel;
}

export function cabinet(
  profile: TableProfile,
  m: Materials,
  style: TableStyle = DEFAULT_TABLE_STYLE,
): Group {
  const parts = new Parts();
  const {length: L, width: W, goalWidth: G, rodHeight, rodDiameter: D} = profile;
  const {
    wallHeight: H,
    frontDepth: F,
    wallThickness: t,
    goalBoxDepth: d,
    goalHeight: h,
  } = profile.cabinet;
  const lining = Math.min(t * 0.1, 2);
  const length = L + 2 * d;
  const endPanel = style === 'leonhart' ? m.trim : m.wood;
  const goalMaterial = style === 'leonhart' ? m.trim : m.goal;
  // Bonzini: only the long rails are painted, the ends stay bare beech.
  const cap = style === 'bonzini' ? m.wood : m.trim;
  const goalFrame = (team: Team) =>
    style === 'leonhart' || style === 'bonzini' ? m.accent : m.team[team];
  parts.box(m.trim, L / 2, W / 2, -F / 2, L, W, F);
  for (const side of [-1, 1]) {
    const y = side === -1 ? 0 : W;
    const outer = y + side * t;
    parts.add(m.wood, sidePanel(profile, t - lining, style), 0, side === -1 ? -lining : outer, 0);
    parts.add(m.liner, sidePanel(profile, lining, style), 0, side === -1 ? 0 : W + lining, 0);
    if (style === 'leonhart') {
      // The long rails expose their cut faces when viewed from either end.
      const offset = 0.1;
      for (const [x, rotation] of [
        [-d - offset, -Math.PI / 2],
        [L + d + offset, Math.PI / 2],
      ] as const) {
        parts.add(
          m.trim,
          new PlaneGeometry(H + F, t).rotateY(rotation),
          x,
          y + (side * t) / 2,
          (H - F) / 2,
        );
      }
    }
    parts.box(
      m.trim,
      L / 2,
      y + (side * t) / 2,
      H + 1,
      length + 2,
      t + 2,
      5,
      2,
    );
    if (style === 'ullrich') {
      parts.box(m.wood, L / 2, y + side * t * 0.8, H + 4, length - 20, 6, 1);
      for (const x of [L * 0.22, L * 0.78]) {
        parts.box(m.dark, x, y, -F * 0.45, L * 0.17, 1, F * 0.37);
        parts.box(m.rubber, x, outer + side * 2, -F * 0.63, L * 0.16, 14, 9, 3);
        parts.box(m.trim, x, outer + side * 6, -F * 0.65, L * 0.13, 9, 4, 1);
      }
      parts.box(m.trim, L / 2, outer, H * 0.1, length, 2, 27);
      parts.box(m.accent, L / 2, outer, -F * 0.05, length, 2, 5);
    } else if (style === 'garlando') {
      // Satin alloy corner guards, two thin reveals and a colour-matched centre panel.
      parts.box(m.wood, L / 2, y + side * t * 0.42, H + 4, length - 10, t * 0.7, 2);
      parts.box(m.accent, L / 2, outer, -F * 0.18, length, 3, 21);
      parts.box(m.trim, L / 2, outer, -F * 0.32, length, 3, 5);
      for (const x of [-d + 15, L + d - 15]) {
        parts.box(m.steel, x, outer, (H - F) / 2, 30, 7, H + F, 3);
      }
      for (let i = -2; i <= 2; i++) {
        const fin = new BoxGeometry(17, 3, 54).rotateY(-0.48 * side);
        parts.add(
          m.team[side < 0 ? 'home' : 'away'],
          fin,
          L / 2 + i * 27,
          outer + side * 2,
          -F * 0.18,
        );
      }
    } else if (style === 'tornado') {
      // Deep two-part case with a metal seam and rubber guards at the black top edge.
      parts.box(m.trim, L / 2, outer, H - 9, length, 4, 22, 2);
      parts.box(m.trim, L / 2, outer, -F * 0.22, length, 5, 28, 2);
      parts.box(m.steel, L / 2, outer + side * 3, -F * 0.22, length, 2, 5);
      for (const x of [0.12 * L, 0.88 * L]) {
        parts.box(m.rubber, x, outer + side * 5, -F * 0.22, 46, 10, 70, 5);
        parts.box(m.steel, x, outer + side * 12, -F * 0.22, 30, 8, 52, 4);
        parts.box(m.dark, x, outer + side * 16, -F * 0.22, 23, 3, 6);
      }
    }
    if (style !== 'leonhart' && style !== 'bonzini') {
      parts.box(m.trim, L / 2, outer, -F * 0.87, length, 3, 12, 1);
      parts.box(m.steel, L / 2, outer, -F * 0.79, length, 2, 2);
    }
    for (const rod of profile.rods) {
      // A bearing has two flanges. Their open centre sits on the rod, below the top rail.
      for (const [face, normal] of [
        [y, -side],
        [outer, side],
      ]) {
        if (style === 'ullrich' && face === outer) {
          const sleeve = new TorusGeometry(D * 1.38, D * 0.22, 6, 20).rotateX(Math.PI / 2);
          parts.add(m.trim, sleeve, rod.x, face + normal * 3, rodHeight);
          for (const sign of [-1, 1]) {
            parts.box(
              m.rubber,
              rod.x + sign * D * 1.48,
              face + normal * 4,
              rodHeight,
              8,
              11,
              17,
              2,
            );
          }
        }
        for (const [r, section, distance, material] of [
          [D * 0.99, D * 0.35, 2, m.rubber],
          [D * 0.73, D * 0.13, 6, m.steel],
          [D * 0.61, D * 0.095, 6, m.dark],
        ] as const) {
          const ring = new TorusGeometry(r, section, 8, 24).rotateX(Math.PI / 2);
          parts.add(material, ring, rod.x, face + normal * distance, rodHeight);
        }
      }
    }
    for (const x of [-d * 0.7, L + d * 0.7]) {
      for (const z of [-F * 0.62, H * 0.62]) {
        parts.cylinder(m.dark, x, outer, z, 9, 3);
        parts.cylinder(m.steel, x, outer + side * 2, z, 7, 3);
        parts.cylinder(m.trim, x, outer + side * 4, z, 3, 2);
      }
    }

    // Open goal tunnel with separate cheek pieces, an overhead lintel and a dark recessed back.
    const x = side === -1 ? 0 : L;
    const middle = x + (side * d) / 2;
    const team = side === -1 ? 'home' : 'away';
    parts.box(endPanel, middle, W / 2, -F / 2, d, W, F);
    parts.box(goalMaterial, middle, W / 2, 0.5, d, G, 1);
    parts.box(goalMaterial, x + side * (d - 4), W / 2, h / 2, 8, G, h);
    for (const dir of [-1, 1]) {
      const cheek = (W - G) / 2;
      const cy = W / 2 + (dir * (G + cheek)) / 2;
      parts.box(endPanel, middle, cy, H / 2, d, cheek, H);
      parts.box(cap, middle, cy, H + 1, d, cheek, 5, 2);
      if (style === 'ullrich') {
        parts.box(m.wood, middle, cy, H + 4, d * 0.79, cheek * 0.9, 3, 1);
        parts.box(m.accent, x + side * d * 0.82, cy, H + 6, 6, cheek * 0.83, 1);
      } else if (style === 'garlando') {
        parts.box(m.wood, middle, cy, H + 4, d, cheek, 4, 2);
        parts.box(m.accent, x + side * d, cy, H - 8, 3, cheek, 9);
      } else if (style === 'tornado') {
        parts.box(m.trim, x + side * d, cy, -F * 0.22, 4, cheek, 28);
        parts.box(m.steel, x + side * (d + 2), cy, -F * 0.22, 2, cheek, 5);
      }
      parts.box(
        goalFrame(team),
        x + side * d * 0.275,
        W / 2 + dir * (G / 2 + 4),
        H + 4,
        d * 0.55,
        9,
        3,
        1,
      );
      parts.box(m.liner, x - side, cy, H / 2, 2, cheek, H);
      parts.box(m.trim, x - side * 2, W / 2 + dir * (G / 2 + 3), h / 2, 5, 6, h);
    }
    // Keep the recessed keeper's swing clear. Conventional goal walls instead have a
    // solid lintel and a continuous cap above the mouth.
    if (recessedGoal(profile)) {
      if (style !== 'leonhart')
        parts.box(m.glazing, x + side * d * 0.275, W / 2, h + 2, d * 0.55, G, 4);
      parts.box(cap, x + side * d * 0.775, W / 2, (h + H) / 2, d * 0.45, G, H - h);
      parts.box(cap, x + side * d * 0.775, W / 2, H + 1, d * 0.45, G, 5, 2);
      parts.box(
        goalFrame(team),
        x + side * d * 0.55,
        W / 2,
        H + 4,
        10,
        G + 18,
        3,
        1,
      );
    } else {
      parts.box(m.liner, middle, W / 2, (h + H) / 2, d, G, H - h);
      parts.box(style === 'garlando' ? m.wood : m.trim, middle, W / 2, H + 1, d, G, 5, 2);
    }
    const counterX = x + side * d * counterDepth(profile);
    parts.cylinder(m.steel, counterX, W / 2, H + 18, 3.8, 246);
    for (const dir of [-1, 1])
      parts.box(m.rubber, counterX, W / 2 + dir * 124, H + 15, 28, 12, 30, 3);
    if (style === 'tornado') {
      const setsY = W / 2 - side * 262;
      parts.cylinder(m.steel, counterX, setsY, H + 18, 3.5, 86);
      for (const dir of [-1, 1])
        parts.box(m.dark, counterX, setsY + dir * 43, H + 15, 23, 13, 30, 4);
      for (let i = 0; i < 3; i++)
        parts.cylinder(m.team[team], counterX, setsY + side * (i * 13 + 4), H + 18, 15, 9);
    }
  }
  return parts.group('Cabinet');
}

/** All pieces are defined in rod-local coordinates, including the flared and grooved grip. */
export function playingRod(
  profile: TableProfile,
  rod: Rod,
  m: Materials,
  paint: Material,
  style: TableStyle = DEFAULT_TABLE_STYLE,
): Group {
  const parts = new Parts();
  const [far, handle] = shaft(profile, rod, 0);
  const side = rod.team === 'home' ? -1 : 1;
  const {figure: f, rodDiameter: D} = profile;
  const grip = profile.cabinet.handleLength;
  const gripStart = handle.y - side * grip;
  parts.cylinder(m.steel, 0, (far.y + gripStart) / 2, 0, D / 2, rod.length - grip);
  parts.cylinder(m.rubber, 0, far.y + side * 4.5, 0, D * 0.55, 9);
  if (style === 'tornado') {
    // A tapered octagonal grip, with fine seams and the exposed steel end cap.
    const handleShape = new CylinderGeometry(D * 1.14, D * 1.01, grip, 8).toNonIndexed();
    if (side < 0) handleShape.rotateX(Math.PI);
    handleShape.computeVertexNormals();
    parts.add(m.accent, handleShape, 0, gripStart + side * grip * 0.5, 0);
    for (const u of [0.04, 0.11, 0.88, 0.95]) {
      const seam = new TorusGeometry(D * (1.01 + u * 0.13), 1.1, 4, 8).rotateX(Math.PI / 2);
      parts.add(m.trim, seam, 0, gripStart + side * grip * u, 0);
    }
    parts.cylinder(m.steel, 0, gripStart + side * (grip - 0.9), 0, D * 0.4, 2);
  } else if (style === 'ullrich') {
    // A removable faceted handle with a screw cap and two collars.
    const handleShape = new CylinderGeometry(D * 1.08, D * 0.99, grip * 0.88, 10);
    if (side < 0) handleShape.rotateX(Math.PI);
    const faceted = handleShape.toNonIndexed();
    faceted.computeVertexNormals();
    parts.add(m.rubber, faceted, 0, gripStart + side * grip * 0.5, 0);
    for (const u of [0.035, 0.965])
      parts.cylinder(m.dark, 0, gripStart + side * grip * u, 0, D * 1.1, grip * 0.07);
    parts.cylinder(m.trim, 0, gripStart + side * grip * 0.1, 0, D * 1.05, grip * 0.05);
    parts.cylinder(m.steel, 0, gripStart + side * (grip - 1), 0, D * 0.36, 2.4);
  } else {
    const profilePoints = [
      [0, 0],
      [0.01, 0.92],
      [0.04, 1.07],
      [0.1, 1.06],
      [0.14, 0.96],
      [0.27, 0.95],
      [0.42, 1.02],
      [0.7, 1.03],
      [0.82, 0.97],
      [0.87, 1.05],
      [0.94, 1.11],
      [0.99, 1],
      [1, 0.77],
      [1, 0],
    ];
    const geometry = new LatheGeometry(
      profilePoints.map(([p, r]) => new Vector2(r * D, p * grip)),
      24,
    );
    if (side < 0) geometry.rotateX(Math.PI);
    parts.add(style === 'garlando' ? m.team[rod.team] : m.rubber, geometry, 0, gripStart, 0);
    if (style !== 'leonhart') {
      for (const u of [0.07, 0.9])
        parts.cylinder(
          m.liner,
          0,
          gripStart + side * grip * u,
          0,
          D * 1.1,
          5,
        );
      for (let i = 0; i < 8; i++) {
        const ring = new TorusGeometry(
          D * (i === 0 || i === 7 ? 0.98 : 1.02),
          0.9,
          5,
          18,
        ).rotateX(Math.PI / 2);
        parts.add(m.dark, ring, 0, gripStart + side * grip * (0.25 + i * 0.075), 0);
      }
    }
  }
  for (const sign of [-1, 1]) {
    const y = bumperSeat(profile, rod, sign);
    parts.cylinder(m.rubber, 0, y + sign * 7.5, 0, D * 0.92, 15);
    parts.cylinder(m.steel, 0, y + sign * 16, 0, D * 0.84, 2);
  }
  const body = playerParts(f, style);
  const finishes = {team: paint, liner: m.liner, dark: m.dark};
  const facing = rod.team === 'home' ? 1 : -1;
  for (const y of rod.figures) {
    for (const {finish, geometry} of body) parts.add(finishes[finish], geometry.clone(), 0, y, 0);
    // The peak of the soccer figure's cap points at the opponent's goal.
    if (style === 'leonhart') {
      parts.box(paint, facing * 16, y, f.headAbovePivot * 0.75, 12, 21, 2.4, 1);
    }
    for (const sign of [-1, 1]) {
      // The washers are part of the Tornado figure.
      if (style === 'tornado') {
        parts.cylinder(paint, 0, y + sign * (f.chestWidth / 2 - 1.6), 0, 16.5, 3.2);
      }
      const chest = (sign * CHEST_DEPTH[style]) / 2;
      if (style === 'ullrich' || style === 'tornado') {
        const pin = new TorusGeometry(2.4, 0.85, 5, 12).rotateY(Math.PI / 2);
        parts.add(m.dark, pin, chest, y, 0);
      } else if (style === 'leonhart') {
        const bolt = new CylinderGeometry(4.5, 4.5, 2, 12).rotateZ(Math.PI / 2);
        parts.add(m.steel, bolt, chest, y, 0);
        parts.box(m.trim, chest + sign, y, 0, 0.4, 5, 1.2);
      } else if (style === 'bonzini' && sign === facing) {
        // The screw sits in the neckline of the shirt.
        const screw = new CylinderGeometry(2.6, 2.6, 2, 12).rotateZ(Math.PI / 2);
        parts.add(m.dark, screw, sign * 12, y, f.headAbovePivot * 0.35);
      }
      // Cross ribs of the striking face. The faces of the Tornado wedge are too slanted for them.
      if (style === 'tornado') continue;
      for (let i = 0; i < 3; i++) {
        parts.box(
          style === 'bonzini' ? m.dark : paint,
          sign * f.footDepth * 0.49,
          y,
          -f.pivotToFoot + 3 + i * 2.7,
          1.8,
          f.footWidth * 0.8,
          1.2,
        );
      }
    }
  }
  return parts.group('Rod ' + rod.index);
}
