export type TableStyle = 'leonhart' | 'ullrich' | 'garlando' | 'tornado' | 'bonzini';

export const DEFAULT_TABLE_STYLE = 'leonhart';

export interface TableAppearance {
  style: TableStyle;
  wood: string;
  surface: string;
  trim: string;
}

export const TABLE_NAMES: Record<TableStyle, string> = {
  leonhart: 'Leonhart',
  ullrich: 'Ullrich',
  garlando: 'Garlando',
  tornado: 'Tornado',
  bonzini: 'Bonzini',
};

export const TABLE_ACCENTS: Record<TableStyle, string> = {
  leonhart: '#59A840',
  ullrich: '#eda83c',
  garlando: '#184d91',
  tornado: '#ecb54a',
  bonzini: '#c9d0d4',
};

/** Visual interpretations. All dimensions and field markings still come from the calibrated profile. */
export const TABLE_STYLES: Record<TableStyle, TableAppearance> = {
  leonhart: {style: 'leonhart', wood: '#59A840', surface: '#577463', trim: '#333536'},
  ullrich: {style: 'ullrich', wood: '#273f5b', surface: '#287569', trim: '#c4ccd0'},
  garlando: {style: 'garlando', wood: '#e6e5dc', surface: '#70a271', trim: '#c0c6ce'},
  tornado: {style: 'tornado', wood: '#53565d', surface: '#45a869', trim: '#252327'},
  bonzini: {style: 'bonzini', wood: '#d9b27c', surface: '#4c9373', trim: '#d8412d'},
};

/** The two tournament counters use contrasting groups of five. */
export function beadFinish(style: TableStyle, index: number) {
  if (style === 'tornado') return index < 5 ? 'dark' : 'accent';
  const white = style === 'garlando' ? index >= 5 : index % 5 === 4;
  return white ? 'liner' : 'team';
}
