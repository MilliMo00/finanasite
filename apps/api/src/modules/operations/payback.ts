import { sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { buildFreeMoney } from '../overview/freeMoney';

/**
 * Payback: what the owners put in (partner contributions) against what the business has earned since
 * the start (net profit, same definition as Overview and P&L). Contributions are capital: they are not
 * revenue and not expenses, so they never change monthly profit.
 *   position = earned so far − invested  (negative = not paid back yet)
 * Profit paid out to the owners (distributions) is part of what was earned: it does not change the position.
 */
const D = (v: Decimal.Value | null | undefined) => new Decimal(v ?? 0);
const money = (d: Decimal) => d.toFixed(2);
const monthsBetween = (from: string, to: string) => {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
};

export async function buildPayback(db: Db, org: string, today: string) {
  const [inv, rev, exp, dist] = await Promise.all([
    db.execute<{ m: string; usd: string }>(sql`
      select to_char(occurred_on, 'YYYY-MM') as m, sum(amount_usd)::text as usd from partner_contributions
       where organization_id = ${org} and deleted_at is null and occurred_on <= ${today} group by 1`),
    db.execute<{ m: string; revenue: string; fees: string }>(sql`
      select to_char(p.occurred_on, 'YYYY-MM') as m, sum(${signedRevenueUsd})::text as revenue, sum(${feeUsd})::text as fees
        from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on <= ${today} group by 1`),
    db.execute<{ m: string; usd: string }>(sql`
      select to_char(e.occurred_on, 'YYYY-MM') as m, sum(${signedExpenseUsd})::text as usd
        from expenses e where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on <= ${today} group by 1`),
    db.execute<{ m: string; usd: string }>(sql`
      select to_char(da.paid_on, 'YYYY-MM') as m, sum(da.amount_usd)::text as usd
        from distribution_allocations da join distributions d on d.id = da.distribution_id
       where da.organization_id = ${org} and d.status = 'paid' and d.deleted_at is null and da.paid_on is not null group by 1`),
  ]);
  const by = <T extends { m: string }>(rows: T[]) => new Map(rows.map((r) => [r.m, r]));
  const invBy = by(inv), revBy = by(rev), expBy = by(exp), distBy = by(dist);
  const all = [...invBy.keys(), ...revBy.keys(), ...expBy.keys()].sort();
  const thisMonth = today.slice(0, 7);
  if (!all.length) return { hasData: false as const };

  let cumInvested = D(0), cumProfit = D(0), cumDistributed = D(0);
  let paidBackIn: string | null = null;
  const months = monthsBetween(all[0]!, thisMonth).map((m) => {
    const invested = D(invBy.get(m)?.usd);
    const revenue = D(revBy.get(m)?.revenue);
    const costs = D(expBy.get(m)?.usd).plus(D(revBy.get(m)?.fees));
    const profit = revenue.minus(costs);
    cumInvested = cumInvested.plus(invested);
    cumProfit = cumProfit.plus(profit);
    cumDistributed = cumDistributed.plus(D(distBy.get(m)?.usd));
    const position = cumProfit.minus(cumInvested);
    if (!paidBackIn && cumInvested.gt(0) && position.gte(0)) paidBackIn = m;
    if (position.lt(0)) paidBackIn = null; // fell back below: not paid back any more
    return {
      month: m, invested: money(invested), revenue: money(revenue), costs: money(costs), profit: money(profit),
      cumInvested: money(cumInvested), cumProfit: money(cumProfit), position: money(position),
    };
  });

  // Pace: average net profit of the last 3 closed months (this month is not over yet).
  const closed = months.filter((r) => r.month < thisMonth).slice(-3);
  const pace = closed.length ? closed.reduce((s, r) => s.plus(r.profit), D(0)).div(closed.length) : null;
  const remaining = Decimal.max(cumInvested.minus(cumProfit), 0);
  const left = (perMonth: Decimal | null) => (remaining.gt(0) && perMonth && perMonth.gt(0) ? remaining.div(perMonth).ceil().toNumber() : null);
  const monthsLeft = left(pace);
  const last = closed.at(-1);

  // This month is not closed: what is still to be paid by its end (salaries, servers, …).
  const fm = await buildFreeMoney(db, org, today);
  const position = cumProfit.minus(cumInvested);

  return {
    hasData: true as const,
    invested: money(cumInvested),
    earned: money(cumProfit),
    distributed: money(cumDistributed),
    position: money(position),
    paidBackPct: cumInvested.gt(0) ? Decimal.max(cumProfit, 0).div(cumInvested).times(100).toFixed(1) : null,
    paidBackIn,
    stillToPayThisMonth: fm.toPay,
    positionAfterThisMonth: money(position.minus(fm.toPay)),
    pace: pace ? money(pace) : null,
    paceMonths: closed.map((r) => r.month),
    remaining: money(remaining),
    monthsLeft,
    /** The same at the pace of the last closed month alone. */
    lastMonth: last ? { month: last.month, profit: last.profit, monthsLeft: left(D(last.profit)) } : null,
    months,
  };
}
