import {TABLE_CONFIG} from '../../table-config';
import {centimetresToMillimetres, createProfile} from './table';
import {GARLANDO, TORNADO} from './tournament-tables';

export {GARLANDO, TORNADO};

/** The table as measured in `src/table-config.ts` (centimetres there, millimetres here). */
export const TABLE = createProfile(centimetresToMillimetres(TABLE_CONFIG));

/** Select before constructing the tracker, so simulation and vision share one geometry. */
export function tableForStyle(style?: string | null) {
  if (style === 'garlando') return GARLANDO;
  if (style === 'tornado') return TORNADO;
  return TABLE;
}
