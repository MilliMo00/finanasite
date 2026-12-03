import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

export type DecimalInput = Decimal.Value | null | undefined;

export const D = (v: DecimalInput): Decimal => new Decimal(v ?? 0);

/** Sum any list of decimal-like values exactly. */
export function sum(values: Iterable<DecimalInput>): Decimal {
  let total = new Decimal(0);
  for (const v of values) total = total.plus(D(v));
  return total;
}

/** Round to reporting precision (2 dp, banker's rounding) and return a DB-safe string. */
export function toMoneyString(v: DecimalInput, dp = 2): string {
  return D(v).toDecimalPlaces(dp).toFixed(dp);
}

/**
 * Convert an amount in its original currency into the reporting currency.
 * `rate` = units of reporting currency per 1 unit of original currency.
 */
export function convert(amount: DecimalInput, rate: DecimalInput): Decimal {
  return D(amount).times(D(rate));
}

/** Percentage (0–100) of part over whole, or null when the whole is zero. */
export function percent(part: DecimalInput, whole: DecimalInput): Decimal | null {
  const w = D(whole);
  if (w.isZero()) return null;
  return D(part).div(w).times(100);
}
