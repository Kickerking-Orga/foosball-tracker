/** Local date as yyyy-mm-dd. */
export function today(): string {
  return isoDate(new Date());
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatDate(isoDate: string): string {
  return parseDate(isoDate).toLocaleDateString('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function percent(successes: number, attempts: number): string {
  return attempts === 0 ? '–' : `${Math.round((successes / attempts) * 100)} %`;
}

/** German number formatting with a fixed number of decimals, e.g. 38,5. */
export function formatNumber(value: number, digits = 1): string {
  return value.toLocaleString('de-DE', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
