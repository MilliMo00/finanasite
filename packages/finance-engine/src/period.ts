import { addDays, addMonths, formatISODate, parseISODate, startOfMonth, type ISODate } from './dates';

export const PERIOD_PRESETS = ['7d', 'month', '30d', '3m', '6m', '12m', 'custom'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export interface Period {
  from: ISODate;
  to: ISODate;
}

/** Resolve a preset to an inclusive date range ending today. */
export function resolvePeriod(preset: PeriodPreset, today: ISODate, custom?: Partial<Period>): Period {
  switch (preset) {
    case '7d': return { from: addDays(today, -6), to: today };
    case 'month': return { from: startOfMonth(today), to: today };
    case '30d': return { from: addDays(today, -29), to: today };
    case '3m': return { from: addDays(addMonths(today, -3), 1), to: today };
    case '6m': return { from: addDays(addMonths(today, -6), 1), to: today };
    case '12m': return { from: addDays(addMonths(today, -12), 1), to: today };
    case 'custom':
      if (!custom?.from || !custom?.to || custom.from > custom.to) throw new Error('Custom period needs from <= to');
      return { from: custom.from, to: custom.to };
  }
}

export function periodDays(p: Period): number {
  return Math.round((parseISODate(p.to).getTime() - parseISODate(p.from).getTime()) / 86_400_000) + 1;
}

/**
 * The period to compare with ("vs previous period"): the equally long period right before `p`;
 * for a part of one month from its 1st (e.g. "this month"), the same days of the month before.
 */
export function previousPeriod(p: Period): Period {
  if (p.from === startOfMonth(p.from) && startOfMonth(p.to) === p.from) {
    const wholeMonth = addDays(p.to, 1) === addMonths(p.from, 1);
    return { from: addMonths(p.from, -1), to: wholeMonth ? addDays(p.from, -1) : addMonths(p.to, -1) };
  }
  const days = periodDays(p);
  return { from: addDays(p.from, -days), to: addDays(p.from, -1) };
}

export type Bucket = 'day' | 'week' | 'month';

/** Day buckets up to ~2 months, months beyond. */
export function bucketFor(p: Period): Bucket {
  return periodDays(p) <= 62 ? 'day' : 'month';
}

/** Every bucket key in the period (YYYY-MM-DD for days, YYYY-MM-01 for months). */
export function bucketKeys(p: Period, bucket: Bucket): ISODate[] {
  const keys: ISODate[] = [];
  if (bucket === 'month') {
    for (let k = startOfMonth(p.from); k <= p.to; k = addMonths(k, 1)) keys.push(k);
  } else {
    for (let k = p.from; k <= p.to; k = addDays(k, 1)) keys.push(k);
  }
  return keys;
}

/** % change from previous to current; null when previous is zero (undefined growth). */
export function changePercent(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export const todayISO = () => formatISODate(new Date());
