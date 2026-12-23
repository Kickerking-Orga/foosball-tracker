import {createProfile, type RodConfig, type RodRole, type Team} from './table';

/**
 * Approximate tournament layouts in millimetres. Figure spacings and painted lines were
 * estimated from perspective-corrected views. These describe the table, independent of
 * camera direction, image size, team colours or the recording used for calibration.
 */
const order: [Team, RodRole][] = [
  ['home', 'goalie'],
  ['home', 'defense'],
  ['away', 'attack'],
  ['home', 'midfield'],
  ['away', 'midfield'],
  ['home', 'attack'],
  ['away', 'defense'],
  ['away', 'goalie'],
];

type RodLayout = {count: number; spacing: number; stop: number; length: number};

function rods(
  field: {length: number; width: number},
  goalieOffset: number,
  layout: Record<RodRole, RodLayout>,
): RodConfig[] {
  const pitch = (field.length - 2 * goalieOffset) / (order.length - 1);
  return order.map(([team, role], index) => {
    const {count, spacing, stop, length} = layout[role];
    return {
      team,
      role,
      x: goalieOffset + index * pitch,
      length,
      stroke: field.width - 2 * stop - (count - 1) * spacing,
      figures: Array.from({length: count}, (_, i) => stop + i * spacing),
    };
  });
}

const garlandoField = {length: 1200, width: 700};
export const GARLANDO = createProfile({
  name: 'Garlando',
  field: garlandoField,
  goal: {width: 210, height: 85},
  ball: {diameter: 34},
  cabinet: {
    wallThickness: 30,
    goalBoxDepth: 120,
    wallHeight: 125,
    frontDepth: 215,
    cornerRamp: 204,
  },
  rodShape: {diameter: 16, height: 84, handleLength: 114, farEndOverhang: 20},
  figure: {headAbovePivot: 42, pivotToFoot: 72, chestWidth: 34, footWidth: 22, footDepth: 25},
  rods: rods(garlandoField, 75, {
    goalie: {count: 1, spacing: 0, stop: 255, length: 1120},
    defense: {count: 2, spacing: 238, stop: 40, length: 1310},
    midfield: {count: 5, spacing: 119, stop: 40, length: 1080},
    attack: {count: 3, spacing: 208, stop: 40, length: 1140},
  }),
  markings: {
    lineWidth: 9,
    centerCircleRadius: 95,
    kickOffSpotRadius: 8,
    penaltyArea: {depth: 250, width: 410},
    goalArea: {depth: 110, width: 266},
    penaltyArc: {center: 190, radius: 110},
    spot: {distance: 190, radius: 5},
  },
});

const tornadoField = {length: 1219, width: 686};
export const TORNADO = createProfile({
  name: 'Tornado',
  field: tornadoField,
  goal: {width: 205, height: 76},
  ball: {diameter: 35},
  cabinet: {wallThickness: 40, goalBoxDepth: 115, wallHeight: 127, frontDepth: 240},
  rodShape: {diameter: 15.9, height: 84, handleLength: 115, farEndOverhang: 20},
  figure: {headAbovePivot: 45, pivotToFoot: 73, chestWidth: 33, footWidth: 23, footDepth: 24},
  rods: rods(tornadoField, 76.2, {
    goalie: {count: 3, spacing: 208, stop: 40, length: 1130},
    defense: {count: 2, spacing: 242, stop: 40, length: 1300},
    midfield: {count: 5, spacing: 121, stop: 40, length: 1060},
    attack: {count: 3, spacing: 186, stop: 40, length: 1170},
  }),
  markings: {
    lineWidth: 12,
    centerLine: false,
    centerCircleRadius: 0,
    kickOffSpotRadius: 0,
    emblemRadius: 120,
    penaltyArea: {depth: 267, width: 368},
    goalArea: {depth: 165, width: 190},
    penaltyArc: {center: 204, radius: 108},
    spot: {
      distance: 410,
      radius: 10,
      sideDots: [32, 63, 94].map((offset) => ({offset, radius: 5.5})),
    },
  },
});
