import {createProfile, type RodConfig, type RodRole, type TableConfig, type Team} from './table';

const LENGTH = 1113;
// Goalie rod centre sits 32 mm in front of the goal wall (high goal); the eight rods are evenly spaced.
const GOALIE_OFFSET = 32;
const ROD_PITCH = (LENGTH - 2 * GOALIE_OFFSET) / 7;

/**
 * Hole spacing and rod lengths of the Leonhart tournament rods (dealer data). Figures are given
 * at the handle stop, 35 mm from the wall: half a chest plus an estimated 18 mm bumper.
 */
const RODS: Record<RodRole, Omit<RodConfig, 'team' | 'role' | 'x'>> = {
  // The single goalie stops 2 mm before the post.
  goalie: {length: 1090, figures: [256.5], stroke: 167},
  defense: {length: 1295, figures: [35, 267], stroke: 378},
  midfield: {length: 1045, figures: [35, 156, 277, 398, 519], stroke: 126},
  attack: {length: 1170, figures: [35, 218, 401], stroke: 244},
};

const ORDER: [Team, RodRole][] = [
  ['home', 'goalie'],
  ['home', 'defense'],
  ['away', 'attack'],
  ['home', 'midfield'],
  ['away', 'midfield'],
  ['home', 'attack'],
  ['away', 'defense'],
  ['away', 'goalie'],
];

/**
 * Leonhart Pro Tournament (1-man goalie, high goal), the reference the tests are written for.
 * Field, goal, ball, rods, hole spacing and figure size are dealer/manufacturer data; rod height
 * follows from the 72 mm pivot-to-foot length plus 12 mm floor clearance. Bumpers (and thus the
 * stroke), wall and goal height and the field lines (measured from a photo, ±1 cm) are estimates.
 */
export const LEONHART_CONFIG: TableConfig = {
  name: 'Leonhart Pro Tournament',
  field: {length: LENGTH, width: 680},
  goal: {width: 205, height: 100},
  ball: {diameter: 35.2},
  cabinet: {wallThickness: 31.5, goalBoxDepth: 158.5, wallHeight: 130, frontDepth: 200},
  rodShape: {diameter: 16, height: 84, handleLength: 110, farEndOverhang: 20},
  figure: {headAbovePivot: 42, pivotToFoot: 72, chestWidth: 34, footWidth: 22, footDepth: 26},
  rods: ORDER.map(([team, role], i) => ({
    team,
    role,
    x: GOALIE_OFFSET + i * ROD_PITCH,
    ...RODS[role],
  })),
  markings: {
    lineWidth: 6,
    centerCircleRadius: 90,
    kickOffSpotRadius: 12,
    penaltyArea: {depth: 260, width: 415},
    goalArea: {depth: 130, width: 280},
    penaltyArc: {center: 185, radius: 130},
    spot: {distance: 335, radius: 6},
  },
};

export const LEONHART_PRO_TOURNAMENT = createProfile(LEONHART_CONFIG);
