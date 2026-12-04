import { sql } from 'drizzle-orm';
import { addDays, addMonths, startOfMonth } from '@metra/finance-engine';
import type { SaasMonth } from '@metra/analytics-engine';
import type { DbOrTx } from '../../db/client';
import { revenueRowCond, signedRevenueUsd } from '../finance/ledger';

/**
 * Customer metrics for METRA's prepaid model. METRA has no subscriptions: customers top up a
 * balance (via TriBit) and spend it. So, when no subscriptions are recorded but METRA top-ups are:
 *
 *   MRR (monthly revenue)  = recognised revenue of the last 30 days (TriBit payments)
 *   paying customer        = a METRA user who topped up in the month (current month: last 30 days)
 *   new                    = first top-up ever in that month
 *   returning              = paid this month, not the previous one, but earlier
 *   churned                = paid the previous month, not this one (complete months only)
 *
 * Returns the same month shape as the subscription engine, so the same charts and averages apply.
 */
const WINDOW_DAYS = 30;
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function hasMetraCustomers(db: DbOrTx, org: string) {
  const [r] = await db.execute<{ n: number }>(sql`
    select (exists (select 1 from metra_topups where organization_id = ${org})
        and not exists (select 1 from subscriptions where organization_id = ${org} and deleted_at is null))::int as n`);
  return r!.n === 1;
}

/** Revenue of the last 30 days, and paying / total METRA customers. */
export async function metraNow(db: DbOrTx, org: string, today: string) {
  const from = addDays(today, -(WINDOW_DAYS - 1));
  const [r] = await db.execute<{ revenue: string; paying: number; total: number }>(sql`
    select (select coalesce(sum(${signedRevenueUsd}), 0) from payments p
             where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on between ${from} and ${today})::text as revenue,
           (select count(distinct metra_user_id) from metra_topups
             where organization_id = ${org} and occurred_at::date between ${from} and ${today})::int as paying,
           (select count(distinct metra_user_id) from metra_topups where organization_id = ${org})::int as total`);
  return { mrr: r2(Number(r!.revenue)), paying: r!.paying, total: r!.total, from };
}

export async function metraSeries(db: DbOrTx, org: string, months: string[], today: string): Promise<SaasMonth[]> {
  const current = startOfMonth(today);
  const windowFrom = addDays(today, -(WINDOW_DAYS - 1));
  const rows = await db.execute<{ u: string; m: string; usd: string }>(sql`
    select metra_user_id as u, date_trunc('month', occurred_at)::date::text as m, sum(amount_usd)::text as usd
      from metra_topups where organization_id = ${org} group by 1, 2`);
  const recent = await db.execute<{ u: string; usd: string }>(sql`
    select metra_user_id as u, sum(amount_usd)::text as usd from metra_topups
     where organization_id = ${org} and occurred_at::date between ${windowFrom} and ${today} group by 1`);
  const firsts = await db.execute<{ u: string; first: string }>(sql`
    select metra_user_id as u, min(occurred_at)::date::text as first from metra_topups where organization_id = ${org} group by 1`);
  const revenue = await db.execute<{ m: string; v: string }>(sql`
    select date_trunc('month', p.occurred_on)::date::text as m, sum(${signedRevenueUsd})::text as v
      from payments p where p.organization_id = ${org} and ${revenueRowCond} group by 1`);
  const revBy = new Map(revenue.map((r) => [r.m, Number(r.v)]));
  const now = await metraNow(db, org, today);

  const byMonth = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = byMonth.get(r.m) ?? new Map<string, number>();
    m.set(r.u, Number(r.usd));
    byMonth.set(r.m, m);
  }
  const firstOf = new Map(firsts.map((r) => [r.u, r.first]));
  const isNew = (u: string, month: string, partial: boolean) => {
    const f = firstOf.get(u) ?? '';
    return partial ? f >= windowFrom : startOfMonth(f) === month;
  };
  return months.map((month) => {
    const partial = month === current;
    const prevMonth = addMonths(month, -1);
    const payers = partial ? new Map(recent.map((r) => [r.u, Number(r.usd)])) : byMonth.get(month) ?? new Map<string, number>();
    const prev = byMonth.get(prevMonth) ?? new Map<string, number>();
    const mrr = partial ? now.mrr : r2(revBy.get(month) ?? 0);
    let newCustomers = 0, reactivated = 0, newMrr = 0;
    for (const [u, v] of payers) {
      if (isNew(u, month, partial)) { newCustomers++; newMrr += v; } else if (!prev.has(u)) reactivated++;
    }
    let churned = 0, churnedMrr = 0;
    if (!partial) for (const [u, v] of prev) if (!payers.has(u)) { churned++; churnedMrr += v; }
    const startMrr = [...prev.values()].reduce((s, v) => s + v, 0);
    return {
      month, partial, mrr, activeCustomers: payers.size, newCustomers, reactivatedCustomers: reactivated, churnedCustomers: churned,
      startCustomers: prev.size, startMrr: r2(startMrr), newMrr: r2(newMrr), churnedMrr: r2(churnedMrr),
      customerChurnPct: !partial && prev.size ? r2((churned / prev.size) * 100) : null,
      revenueChurnPct: !partial && startMrr > 0 ? r2((churnedMrr / startMrr) * 100) : null,
      arpu: payers.size ? r2(mrr / payers.size) : null,
    } satisfies SaasMonth;
  });
}
