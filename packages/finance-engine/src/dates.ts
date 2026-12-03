/** Date helpers operating on calendar dates (YYYY-MM-DD), timezone-free. */

export type ISODate = string;

export function parseISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

export function formatISODate(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: ISODate, days: number): ISODate {
  const d = parseISODate(s);
  d.setUTCDate(d.getUTCDate() + days);
  return formatISODate(d);
}

/**
 * Add calendar months, clamping to the last day of the target month
 * (Jan 31 + 1 month = Feb 28/29), always computed from the anchor day.
 */
export function addMonths(s: ISODate, months: number, anchorDay?: number): ISODate {
  const d = parseISODate(s);
  const day = anchorDay ?? d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return formatISODate(target);
}

export function startOfMonth(s: ISODate): ISODate {
  return s.slice(0, 7) + '-01';
}

export function monthKey(s: ISODate): string {
  return s.slice(0, 7);
}

export function compareISO(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
