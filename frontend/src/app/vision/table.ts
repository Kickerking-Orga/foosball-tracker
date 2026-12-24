/**
 * Table model. Coordinates are millimetres on the playing field:
 * x runs along the table from the home goal (x = 0) to the away goal (x = length),
 * y runs across the table from one side wall (y = 0) to the other (y = width).
 * Home attacks towards +x, away attacks towards -x.
 */

import type {Point} from './geometry';

export type Team = 'home' | 'away';
export type RodRole = 'goalie' | 'defense' | 'midfield' | 'attack';

export interface Rod {
  index: number;
  team: Team;
  role: RodRole;
  /** Rod centre line, mm from the home goal wall. */
  x: number;
  /** Figure centres (table y), ascending, with the rod in its middle position. */
  figures: number[];
  /** How far the figures can move from the middle position to either side (mm). */
  travel: number;
  /** Rod length in mm, handle included. */
  length: number;
}

/** Figure dimensions in mm, measured from the rod axis (pivot). */
export interface FigureShape {
  headAbovePivot: number;
  pivotToFoot: number;
  chestWidth: number;
  footWidth: number;
  /** Foot size along the table. */
  footDepth: number;
}

/** Cabinet geometry for rendering and for masking the area hidden behind the rim. */
export interface CabinetShape {
  wallThickness: number;
  /** Depth of the goal boxes behind the goal lines. */
  goalBoxDepth: number;
  wallHeight: number;
  /** Rising corners that return the ball: how far they reach along each wall. */
  cornerRamp?: number;
  /** Visible cabinet front below the field. */
  frontDepth: number;
  goalHeight: number;
  handleLength: number;
  /** Rod end beyond the outer wall on the side without handle, rod pulled to its handle stop. */
  farEndOverhang: number;
}

/**
 * A score counter seen by somebody who stands at that end of the table and looks at it (mm):
 * beads on a bar. `x` runs along the cabinet from left to right, `y` away from the field.
 */
export interface CounterShape {
  /** Axis of the bar above the field, its distance from it, and the half height that is compared. */
  z: number;
  y: number;
  half: number;
  /** The beads slide between these two stops. */
  left: number;
  right: number;
  bead: number;
  /** Beads of one colour, from left to right. */
  groups: readonly number[];
  /**
   * How far it may be from here at most, sideways (mm) and in size. Short if the stops look like
   * beads, as one bead more would fit nearly as well.
   */
  reach?: readonly [number, number];
  /** Parts beside the bar that look like one of the groups: from, to, group. */
  fixed?: readonly [number, number, number][];
}

export interface TableProfile {
  name: string;
  length: number;
  width: number;
  goalWidth: number;
  /** Where the goals lie across the table, if not in the middle. */
  mouth?: { min: number; max: number };
  ballDiameter: number;
  /** Width of a figure's foot across the table, used for blocking. */
  figureWidth: number;
  figure: FigureShape;
  rodDiameter: number;
  /** Height of the rod axis above the playing field. */
  rodHeight: number;
  rods: Rod[];
  /** Printed field lines; players use them for orientation. */
  markings: FieldMarking[];
  markingWidth: number;
  /** A coloured emblem in the middle of the field reaches this far (mm). */
  emblemRadius?: number;
  cabinet: CabinetShape;
  /** The score counters at both ends, if their beads can be read. */
  counter?: CounterShape;
}

export type FieldMarking =
  | { kind: 'line'; points: Point[]; area?: 'penalty' | 'goal' }
  | { kind: 'circle'; center: Point; radius: number }
  /** Angles in degrees, counter-clockwise from +x. */
  | { kind: 'arc'; center: Point; radius: number; from: number; to: number }
  | { kind: 'dot'; center: Point; radius: number };

/**
 * Measured dimensions of a table in mm, the way they can be measured at a real table
 * (see `src/table-config.ts`). `createProfile` turns them into the model used everywhere.
 */
export interface TableConfig {
  name: string;
  field: { length: number; width: number };
  goal: { width: number; height: number };
  ball: { diameter: number };
  cabinet: {
    wallThickness: number;
    goalBoxDepth: number;
    wallHeight: number;
    frontDepth: number;
    cornerRamp?: number;
  };
  rodShape: { diameter: number; height: number; handleLength: number; farEndOverhang: number };
  figure: FigureShape;
  /** All eight rods from the home goal to the away goal. */
  rods: RodConfig[];
  markings: MarkingsConfig;
}

export interface RodConfig {
  team: Team;
  role: RodRole;
  /** Rod centre, mm from the home goal wall. */
  x: number;
  /** Rod length from the far end to the end of the handle. */
  length: number;
  /** Figure centres with the rod pulled to its handle stop, mm from the wall on the handle side. */
  figures: number[];
  /** Way of the figures from one stop to the other. */
  stroke: number;
}

/** Field lines; a size of 0 leaves the element out. Distances are measured from the goal line. */
export interface MarkingsConfig {
  lineWidth: number;
  centerLine?: boolean;
  centerCircleRadius: number;
  kickOffSpotRadius: number;
  /** Reach of a coloured emblem printed in the middle of the field. */
  emblemRadius?: number;
  penaltyArea: { depth: number; width: number };
  goalArea: { depth: number; width: number };
  /** Arc in front of the penalty area; only the part outside the area is drawn. */
  penaltyArc: { center: number; radius: number };
  spot: { distance: number; radius: number; sideDots?: {offset: number; radius: number}[] };
}

/**
 * A config given in centimetres, as in `src/table-config.ts`, in millimetres – the unit of the
 * model. Every number in a `TableConfig` is a length.
 */
export function centimetresToMillimetres(config: TableConfig): TableConfig {
  return scaleLengths(config, 10);
}

function scaleLengths<T>(value: T, factor: number): T {
  // Rounded, so 25.65 cm becomes 256.5 mm and not 256.49999999999997.
  if (typeof value === 'number') {
    return (Math.round(value * factor * 1e6) / 1e6) as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => scaleLengths(v, factor)) as T;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, scaleLengths(v, factor)]),
    ) as T;
  }
  return value;
}

export function createProfile(config: TableConfig): TableProfile {
  const {length, width} = config.field;
  return {
    name: config.name,
    length,
    width,
    goalWidth: config.goal.width,
    ballDiameter: config.ball.diameter,
    figureWidth: config.figure.footWidth,
    figure: config.figure,
    rodDiameter: config.rodShape.diameter,
    rodHeight: config.rodShape.height,
    rods: config.rods.map((rod, index) => {
      const travel = rod.stroke / 2;
      // Home players hold their handles on the y = 0 side, away players on the other.
      const figures = rod.figures
        .map((d) => (rod.team === 'home' ? d + travel : width - d - travel))
        .sort((a, b) => a - b);
      return {
        index,
        team: rod.team,
        role: rod.role,
        x: rod.x,
        figures,
        travel,
        length: rod.length,
      };
    }),
    markings: fieldMarkings(config.markings, length, width),
    markingWidth: config.markings.lineWidth,
    emblemRadius: config.markings.emblemRadius,
    cabinet: {
      ...config.cabinet,
      goalHeight: config.goal.height,
      handleLength: config.rodShape.handleLength,
      farEndOverhang: config.rodShape.farEndOverhang,
    },
  };
}

/** Field lines like a football pitch, the same at both ends. */
function fieldMarkings(m: MarkingsConfig, L: number, W: number): FieldMarking[] {
  const axis = W / 2;
  const end = (far: boolean): FieldMarking[] => {
    const at = (x: number, y: number): Point => (far ? {x: L - x, y: W - y} : {x, y});
    const box = (
      {depth, width}: {depth: number; width: number},
      area: 'penalty' | 'goal',
    ): FieldMarking[] =>
      depth > 0 && width > 0
      ? [
          {
            kind: 'line',
            area,
            points: [
              at(0, axis - width / 2),
              at(depth, axis - width / 2),
              at(depth, axis + width / 2),
              at(0, axis + width / 2),
            ],
          },
        ]
      : [];
    const marks = [...box(m.penaltyArea, 'penalty'), ...box(m.goalArea, 'goal')];
    const {center, radius} = m.penaltyArc;
    // Only the part outside the penalty area is drawn.
    const inside = (m.penaltyArea.depth - center) / radius;
    if (radius > 0 && inside < 1) {
      const halfAngle = (Math.acos(Math.max(-1, inside)) * 180) / Math.PI;
      const facing = far ? 180 : 0;
      marks.push({
                   kind: 'arc',
                   center: at(center, axis),
                   radius,
                   from: facing - halfAngle,
                   to: facing + halfAngle,
                 });
    }
    if (m.spot.radius > 0) {
      marks.push({kind: 'dot', center: at(m.spot.distance, axis), radius: m.spot.radius});
    }
    for (const {offset, radius} of m.spot.sideDots ?? []) {
      for (const y of [axis - offset, axis + offset]) {
        marks.push({kind: 'dot', center: at(m.spot.distance, y), radius});
      }
    }
    return marks;
  };

  const center: FieldMarking[] = [];
  if (m.centerLine !== false) {
    center.push({
      kind: 'line',
      points: [
        {x: L / 2, y: 0},
        {x: L / 2, y: W},
      ],
    });
  }
  if (m.centerCircleRadius > 0) {
    center.push({kind: 'circle', center: {x: L / 2, y: axis}, radius: m.centerCircleRadius});
  }
  if (m.kickOffSpotRadius > 0) {
    center.push({kind: 'dot', center: {x: L / 2, y: axis}, radius: m.kickOffSpotRadius});
  }
  return [...center, ...end(false), ...end(true)];
}

/** Polyline through a marking, for drawing it with any projection. */
export function markingPath(marking: FieldMarking, segments = 48): Point[] {
  switch (marking.kind) {
    case 'line':
      return marking.points;
    case 'circle':
    case 'dot':
      return Array.from({length: segments + 1}, (_, i) => {
        const a = (i / segments) * Math.PI * 2;
        return {
          x: marking.center.x + marking.radius * Math.cos(a),
          y: marking.center.y + marking.radius * Math.sin(a),
        };
      });
    case 'arc':
      return Array.from({length: segments + 1}, (_, i) => {
        const a = ((marking.from + ((marking.to - marking.from) * i) / segments) * Math.PI) / 180;
        return {
          x: marking.center.x + marking.radius * Math.cos(a),
          y: marking.center.y + marking.radius * Math.sin(a),
        };
      });
  }
}

export const ROLE_LABELS: Record<RodRole, string> = {
  goalie: 'Torwart',
  defense: 'Abwehr',
  midfield: 'Mittelfeld',
  attack: 'Sturm',
};

/** Rods as players call them, by the number of figures. */
export const ROD_NAMES: Record<RodRole, string> = {
  goalie: 'Torwart',
  defense: '2er',
  midfield: '5er',
  attack: '3er',
};

export const TEAM_LABELS: Record<Team, string> = {
  home: 'Heim',
  away: 'Gast',
};

export function attackDirection(team: Team): 1 | -1 {
  return team === 'home' ? 1 : -1;
}

/** x of the goal line the given team shoots at. */
export function targetGoalX(profile: TableProfile, team: Team): number {
  return team === 'home' ? profile.length : 0;
}

export function goalMouth(profile: TableProfile): { min: number; max: number } {
  const center = profile.width / 2;
  return (
    profile.mouth ?? {min: center - profile.goalWidth / 2, max: center + profile.goalWidth / 2}
  );
}

/** Outer toe arc plus the ball radius and 10% of its diameter for projection uncertainty. */
export function maxContactReach(profile: TableProfile): number {
  const {pivotToFoot, footDepth} = profile.figure;
  return Math.hypot(pivotToFoot, footDepth / 2) + 0.6 * profile.ballDiameter;
}

/** Where a rod ends (mm across the table), at the far side and at the end of its handle. */
export function shaftEnds(profile: TableProfile, rod: Rod, offset: number): [number, number] {
  const {width, cabinet} = profile;
  const direction = rod.team === 'home' ? -1 : 1;
  const far =
    width / 2 -
    direction * (width / 2 + cabinet.wallThickness + rod.travel + cabinet.farEndOverhang) +
    offset;
  return [far, far + direction * rod.length];
}

/** Nearest rod whose figures can play a ball at position x, or null if the ball is between rods. */
export function controllingRod(profile: TableProfile, x: number, reach: number): Rod | null {
  let best: Rod | null = null;
  for (const rod of profile.rods) {
    const d = Math.abs(rod.x - x);
    if (d <= reach && (best === null || d < Math.abs(best.x - x))) {
      best = rod;
    }
  }
  return best;
}

/** The rod closest to x; between two rods the one that would get a dead ball back into play. */
export function nearestRod(profile: TableProfile, x: number): Rod | null {
  return controllingRod(profile, x, Infinity);
}

export function rodLabel(rod: Rod): string {
  return `${ROLE_LABELS[rod.role]} ${TEAM_LABELS[rod.team]}`;
}
