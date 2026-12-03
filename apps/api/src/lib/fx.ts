import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { REPORTING_CURRENCY } from '@metra/shared';
import type { DbOrTx } from '../db/client';
import { exchangeRates } from '../db/schema';
import { badRequest } from './errors';

/**
 * Rate (USD per 1 unit of `currency`) valid on `date`: the explicit value if given,
 * else the most recent stored rate on or before that date.
 */
export async function resolveFxRate(
  db: DbOrTx, orgId: string, currency: string, date: string, provided?: string | null, field = 'fxRate',
): Promise<string> {
  if (currency === REPORTING_CURRENCY) return '1';
  if (provided) return provided;
  const [r] = await db
    .select({ rate: exchangeRates.rate })
    .from(exchangeRates)
    .where(and(eq(exchangeRates.organizationId, orgId), eq(exchangeRates.baseCode, currency), eq(exchangeRates.quoteCode, REPORTING_CURRENCY), lte(exchangeRates.rateDate, date)))
    .orderBy(desc(exchangeRates.rateDate))
    .limit(1);
  if (!r) {
    throw badRequest(`No ${currency}→USD exchange rate on or before ${date}`, {
      [field]: [`Enter the ${currency}→USD rate, or add one under Finance → Exchange rates.`],
    });
  }
  return r.rate;
}

/** Latest known rate per currency (for valuing balances today). USD is always 1. */
export async function latestRates(db: DbOrTx, orgId: string): Promise<Map<string, string>> {
  const rows = await db.execute<{ base_code: string; rate: string }>(sql`
    select distinct on (base_code) base_code, rate::text as rate
    from ${exchangeRates}
    where organization_id = ${orgId} and quote_code = ${REPORTING_CURRENCY}
    order by base_code, rate_date desc`);
  const map = new Map<string, string>([[REPORTING_CURRENCY, '1']]);
  for (const r of rows) map.set(r.base_code, r.rate);
  return map;
}
