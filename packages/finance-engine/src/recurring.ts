import type Decimal from 'decimal.js';
import type { BillingInterval } from '@metra/shared';
import { D, type DecimalInput } from './money';
import { addDays, addMonths, compareISO, parseISODate, type ISODate } from './dates';

export interface IntervalSpec {
  interval: BillingInterval;
  /** For `custom`: number of days between payments. Ignored otherwise. */
  customDays?: number | null;
}

const MONTHS_PER_INTERVAL: Record<Exclude<BillingInterval, 'weekly' | 'custom'>, number> = {
  monthly: 1,
  quarterly: 3,
  semi_annually: 6,
  annually: 12,
};

/** Average days per month used for normalising day-based intervals (365.25 / 12). */
const DAYS_PER_MONTH = 30.4375;

/** Next due date after `date` following the interval. Monthly-type intervals keep the anchor day. */
export function nextDate(date: ISODate, spec: IntervalSpec, anchorDay?: number): ISODate {
  switch (spec.interval) {
    case 'weekly':
      return addDays(date, 7);
    case 'custom': {
      const days = spec.customDays ?? 0;
      if (!Number.isInteger(days) || days < 1) throw new Error('Custom interval requires customDays >= 1');
      return addDays(date, days);
    }
    default:
      return addMonths(date, MONTHS_PER_INTERVAL[spec.interval], anchorDay);
  }
}

/**
 * All due dates of a schedule falling within [from, to] (inclusive), starting at `start`,
 * never after `end` (if given). Capped by `limit` as a safety net.
 */
export function occurrencesBetween(
  start: ISODate,
  spec: IntervalSpec,
  from: ISODate,
  to: ISODate,
  end?: ISODate | null,
  limit = 1000,
  anchor?: number,
): ISODate[] {
  const out: ISODate[] = [];
  const anchorDay = anchor ?? parseISODate(start).getUTCDate();
  let cur = start;
  let guard = 0;
  while (compareISO(cur, to) <= 0 && (!end || compareISO(cur, end) <= 0) && guard < 100_000) {
    if (compareISO(cur, from) >= 0) {
      out.push(cur);
      if (out.length >= limit) break;
    }
    cur = nextDate(cur, spec, anchorDay);
    guard++;
  }
  return out;
}

/** Normalised monthly cost of one recurring amount (used for "monthly recurring expenses"). */
export function monthlyEquivalent(amount: DecimalInput, spec: IntervalSpec): Decimal {
  const a = D(amount);
  switch (spec.interval) {
    case 'weekly':
      return a.times(52).div(12);
    case 'custom': {
      const days = spec.customDays ?? 0;
      if (days < 1) return D(0);
      return a.times(DAYS_PER_MONTH).div(days);
    }
    default:
      return a.div(MONTHS_PER_INTERVAL[spec.interval]);
  }
}

export function annualEquivalent(amount: DecimalInput, spec: IntervalSpec): Decimal {
  return monthlyEquivalent(amount, spec).times(12);
}

/** First schedule date (anchored on `start`) that is on or after `onOrAfter`; null if past `end`. */
export function firstOnOrAfter(start: ISODate, spec: IntervalSpec, onOrAfter: ISODate, end?: ISODate | null): ISODate | null {
  const anchorDay = parseISODate(start).getUTCDate();
  let cur = start;
  for (let i = 0; i < 100_000 && compareISO(cur, onOrAfter) < 0; i++) cur = nextDate(cur, spec, anchorDay);
  if (end && compareISO(cur, end) > 0) return null;
  return cur;
}
