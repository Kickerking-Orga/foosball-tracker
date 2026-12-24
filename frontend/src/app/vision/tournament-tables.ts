import {createProfile, type RodConfig, type RodRole, type TableProfile, type Team} from './table';

/**
 * Approximate tournament layouts in millimetres. Figure spacings and painted lines were
 * estimated from perspective-corrected views. These describe the table, independent of
 * camera direction, image size, team colours or the recording used for calibration.
 *
 * Figures: height and distance from rod to foot are dealer data, widths were read from product
 * photos. The Bonzini hole spacing and field length are dealer data, its field width and rod
 * positions were measured in tournament recordings.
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
export const GARLANDO: TableProfile = {
  ...createProfile({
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
    // A real foot is about 16 mm deep. Leg angles and held balls are tuned to the larger value.
    figure: {headAbovePivot: 40, pivotToFoot: 73, chestWidth: 36, footWidth: 21, footDepth: 25},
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
  }),
  counter: {z: 111, y: 40, half: 12, left: 291, right: 485, bead: 21.6, groups: [3, 5]},
};

const tornadoField = {length: 1219, width: 686};
export const TORNADO: TableProfile = {
  ...createProfile({
    name: 'Tornado',
    field: tornadoField,
    goal: {width: 205, height: 76},
    ball: {diameter: 35},
    cabinet: {wallThickness: 40, goalBoxDepth: 115, wallHeight: 127, frontDepth: 240},
    rodShape: {diameter: 15.9, height: 84, handleLength: 115, farEndOverhang: 20},
    figure: {headAbovePivot: 35, pivotToFoot: 72, chestWidth: 32, footWidth: 22, footDepth: 21},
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
  }),
  counter: {
    z: 142,
    y: 61,
    half: 9,
    left: 253,
    right: 434,
    bead: 13.6,
    groups: [3, 5],
    reach: [14, 0.06],
  },
};

const bonziniField = {length: 1220, width: 710};
export const BONZINI: TableProfile = {
  ...createProfile({
    name: 'Bonzini',
    field: bonziniField,
    goal: {width: 200, height: 85},
    ball: {diameter: 34.5},
    cabinet: {wallThickness: 40, goalBoxDepth: 145, wallHeight: 150, frontDepth: 230},
    // Telescopic rods: the far end stays in the cabinet. Drawn as one solid shaft here.
    rodShape: {diameter: 14, height: 86, handleLength: 120, farEndOverhang: 2},
    figure: {headAbovePivot: 45, pivotToFoot: 81, chestWidth: 34, footWidth: 20, footDepth: 18},
    rods: rods(bonziniField, 35, {
      goalie: {count: 1, spacing: 0, stop: 262, length: 1120},
      defense: {count: 2, spacing: 285, stop: 37, length: 1290},
      midfield: {count: 5, spacing: 125, stop: 37, length: 1070},
      attack: {count: 3, spacing: 200, stop: 37, length: 1170},
    }),
    // The cloth of the B90 has no lines.
    markings: {
      lineWidth: 0,
      centerLine: false,
      centerCircleRadius: 0,
      kickOffSpotRadius: 0,
      penaltyArea: {depth: 0, width: 0},
      goalArea: {depth: 0, width: 0},
      penaltyArc: {center: 0, radius: 0},
      spot: {distance: 0, radius: 0},
    },
  }),
  counter: {
    z: 135,
    y: 62,
    half: 12,
    left: 271,
    right: 494,
    bead: 14.5,
    groups: [3, 5],
    reach: [24, 0.07],
  },
};
