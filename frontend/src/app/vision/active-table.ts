import {TABLE_CONFIG} from '../../table-config';
import {centimetresToMillimetres, createProfile} from './table';
import {BONZINI, GARLANDO, TORNADO} from './tournament-tables';

export {BONZINI, GARLANDO, TORNADO};

/** The table as measured in `src/table-config.ts` (centimetres there, millimetres here). */
export const TABLE = createProfile(centimetresToMillimetres(TABLE_CONFIG));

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
