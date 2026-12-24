import {TABLE_CONFIG} from '../../table-config';
import {centimetresToMillimetres, createProfile, type TableProfile} from './table';
import {BONZINI, GARLANDO, TORNADO} from './tournament-tables';

export {BONZINI, GARLANDO, TORNADO};

/** The table as measured in `src/table-config.ts` (centimetres there, millimetres here). */
export const TABLE: TableProfile = {
  ...createProfile(centimetresToMillimetres(TABLE_CONFIG)),
  counter: {
    z: 105,
    y: 151,
    half: 6,
    left: 485,
    right: 601,
    bead: 19.4,
    groups: [4],
    // The two beads for sets, and the plate in between.
    fixed: [
      [420, 461, 1],
      [461, 485, 5],
    ],
  },
};

/**
 * Select before constructing the tracker, so simulation and vision share one geometry.
 * Ullrich uses the measured table as well: its figure differs from the Leonhart one in shape,
 * but by no more than 2 mm in any dimension.
 */
export function tableForStyle(style?: string | null) {
  if (style === 'garlando') return GARLANDO;
  if (style === 'tornado') return TORNADO;
  if (style === 'bonzini') return BONZINI;
  return TABLE;
}
