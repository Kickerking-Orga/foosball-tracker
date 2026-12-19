import {TABLE_CONFIG} from '../../table-config';
import {centimetresToMillimetres, createProfile} from './table';

/** The table as measured in `src/table-config.ts` (centimetres there, millimetres here). */
export const TABLE = createProfile(centimetresToMillimetres(TABLE_CONFIG));
