import {InjectionToken, isDevMode} from '@angular/core';
import {tableForStyle} from '../vision/active-table';
import {DEFAULT_TABLE_STYLE, TABLE_STYLES, type TableStyle} from './table-styles';

/** Local library metadata only. Opening a title seeks to a useful camera view.
 * No recording ID or labelled ball positions reach the analyser. */
export interface Example {
  id: string;
  title: string;
  style: TableStyle;
  start: number;
  youtube?: string;
}

export const EXAMPLES: readonly Example[] = [
  {id: 'leonhart-original', title: 'Leonhart · Original', style: 'leonhart', start: 18},
  {
    id: 'gar',
    title: 'Garlando · Burmetler / Burmetler',
    style: 'garlando',
    start: 75,
    youtube: 'xw70pa5zdyc',
  },
  {
    id: 'tor',
    title: 'Tornado · Spredeman / Moore',
    style: 'tornado',
    start: 129,
    youtube: 'vNVKCG_mbvc',
  },
  {
    id: 'leo',
    title: 'Leonhart · Spredeman / Aust',
    style: 'leonhart',
    start: 33,
    youtube: 'SoHUlpts6a0',
  },
  {
    id: 'bon',
    title: 'Bonzini · Deutschland / Frankreich',
    style: DEFAULT_TABLE_STYLE,
    start: 45,
    youtube: 'I62p3YHm1-o',
  },
  {id: 'hes', title: 'Ullrich · Hessen 2011', style: 'ullrich', start: 81, youtube: 'suUre2ZJmOU'},
  {id: 'low', title: 'Tornado · Moore / Park', style: 'tornado', start: 43, youtube: '-vnm7junh6Q'},
  {
    id: 'ham',
    title: 'Hamburg · St. Pauli 05',
    style: DEFAULT_TABLE_STYLE,
    start: 63,
    youtube: 'qn1QHnHohqU',
  },
];

export function exampleFrom(search: string) {
  const id = new URLSearchParams(search).get('example');
  return isDevMode() ? EXAMPLES.find((item) => item.id === id) : undefined;
}

export function initialStyle(search: string): TableStyle {
  const style = new URLSearchParams(search).get('table');
  if (style === 'classic') return DEFAULT_TABLE_STYLE;
  return style && Object.hasOwn(TABLE_STYLES, style)
    ? (style as TableStyle)
    : (exampleFrom(search)?.style ?? DEFAULT_TABLE_STYLE);
}

// Each tab owns the geometry it started with. All its workers, replay views,
// statistics and the simulator must use the same physical table.
export const LIVE_PROFILE = new InjectionToken('Live table profile', {
  factory: () => tableForStyle(initialStyle(location.search)),
});
