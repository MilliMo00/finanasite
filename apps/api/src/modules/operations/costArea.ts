import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { isoDate, type BillingInterval } from '@metra/shared';
import { addDays, addMonths, monthlyEquivalent, startOfMonth, todayISO } from '@metra/finance-engine';
import type { DbOrTx } from '../../db/client';
import { latestRates } from '../../lib/fx';
import { areaCond, COST_AREAS, expenseRowCond, signedExpenseUsd, type CostArea } from '../finance/ledger';
import { budgetMonth } from '../planning/budgets';

export const periodQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const r2 = (n: number) => Math.round(n * 100) / 100;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Resolve a period (default: month to date) and the equally long period before it. */
export function resolvePeriod(q: { from?: string; to?: string }, today = todayISO()) {
  const from = q.from ?? startOfMonth(today);
  const to = q.to ?? today;
  const len = daysBetween(from, to);
  return { from, to, prevFrom: addDays(from, -(len + 1)), prevTo: addDays(from, -1) };
}

/**
 * Spending report for one cost area (definition: ledger `areaCond`). Only paid expenses count,
 * exactly like Total expenses; recurring and planned items are shown as upcoming, never as spent.
 */
export async function costAreaReport(db: DbOrTx, org: string, area: CostArea, q: { from?: string; to?: string }) {
  const today = todayISO();
  const p = resolvePeriod(q, today);
  const inArea = areaCond(area);
  const trendFrom = addMonths(startOfMonth(today), -11);
  const horizon = addDays(today, 60);

  const [totals, monthly, byCategory, byVendor, recurring, upcoming, rates, budget] = await Promise.all([
    db.execute<{ cur: string; prev: string; n: string }>(sql`
      select coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on between ${p.from} and ${p.to}), 0)::text as cur,
             coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on between ${p.prevFrom} and ${p.prevTo}), 0)::text as prev,
             count(*) filter (where e.occurred_on between ${p.from} and ${p.to})::text as n
        from expenses e where e.organization_id = ${org} and ${expenseRowCond} and ${inArea}`),
    db.execute<{ month: string; value: string }>(sql`
      with months as (select generate_series(${trendFrom}::date, ${startOfMonth(today)}::date, interval '1 month')::date as m)
      select months.m::text as month, coalesce(sum(${signedExpenseUsd}), 0)::text as value
        from months left join expenses e on date_trunc('month', e.occurred_on) = months.m
             and e.organization_id = ${org} and ${expenseRowCond} and ${inArea}
       group by months.m order by months.m`),
    db.execute<{ name: string; value: string }>(sql`
      select coalesce(sc.name, c.name, 'Uncategorized') as name, sum(${signedExpenseUsd})::text as value
        from expenses e left join categories c on c.id = e.category_id left join categories sc on sc.id = e.subcategory_id
       where e.organization_id = ${org} and ${expenseRowCond} and ${inArea} and e.occurred_on between ${p.from} and ${p.to}
       group by 1 order by sum(${signedExpenseUsd}) desc`),
    db.execute<{ name: string; value: string }>(sql`
      select coalesce(v.name, 'No vendor') as name, sum(${signedExpenseUsd})::text as value
        from expenses e left join vendors v on v.id = e.vendor_id
       where e.organization_id = ${org} and ${expenseRowCond} and ${inArea} and e.occurred_on between ${p.from} and ${p.to}
       group by 1 order by sum(${signedExpenseUsd}) desc limit 20`),
    db.execute<{ id: string; name: string; amount: string; currency: string; billing_interval: string; custom_interval_days: number | null; next_payment_on: string | null; vendor: string | null }>(sql`
      select r.id::text, r.name, r.amount::text, r.currency, r.billing_interval::text, r.custom_interval_days, r.next_payment_on::text, v.name as vendor
        from recurring_expenses r left join vendors v on v.id = r.vendor_id
       where r.organization_id = ${org} and r.deleted_at is null and r.status = 'active' and ${areaCond(area, 'r', false)}
       order by r.next_payment_on nulls last, r.name`),
    db.execute<{ kind: string; id: string; name: string; due_on: string; amount: string; currency: string }>(sql`
      select 'recurring' as kind, o.id::text, r.name, o.due_on::text, o.amount::text, o.currency
        from recurring_expense_occurrences o join recurring_expenses r on r.id = o.recurring_expense_id and r.deleted_at is null
       where o.organization_id = ${org} and o.status = 'expected' and o.due_on <= ${horizon} and ${areaCond(area, 'r', false)}
      union all
      select 'planned', pe.id::text, pe.description, pe.due_on::text, pe.amount::text, pe.currency
        from planned_expenses pe
       where pe.organization_id = ${org} and pe.deleted_at is null and pe.status in ('planned','approved','due') and pe.due_on <= ${horizon}
         and ${areaCond(area, 'pe', !!COST_AREAS[area].link)}
      order by 4`),
    latestRates(db, org),
    budgetMonth(db, org, today.slice(0, 7)),
  ]);

  const usd = (amount: string, currency: string) => { const r = rates.get(currency); return r ? r2(Number(amount) * Number(r)) : null; };
  const recurringItems = recurring.map((r) => {
    const monthly = monthlyEquivalent(r.amount, { interval: r.billing_interval as BillingInterval, customDays: r.custom_interval_days ?? undefined });
    return { id: r.id, name: r.name, vendor: r.vendor, amount: r.amount, currency: r.currency, billingInterval: r.billing_interval, nextPaymentOn: r.next_payment_on, monthlyUsd: usd(monthly.toFixed(2), r.currency) };
  });
  const upcomingItems = upcoming.map((u) => ({ kind: u.kind, id: u.id, name: u.name, dueOn: u.due_on, amount: u.amount, currency: u.currency, amountUsd: usd(u.amount, u.currency), overdue: u.due_on < today }));
  const t = totals[0]!;
  const cur = r2(Number(t.cur)), prev = r2(Number(t.prev));
  const deptName = COST_AREAS[area].names[0];
  const line = budget.lines.find((l) => l.name.toLowerCase() === deptName);

  return {
    period: p,
    spent: cur,
    previous: prev,
    changePct: prev > 0 ? r2(((cur - prev) / prev) * 100) : null,
    expenseCount: Number(t.n),
    monthly: monthly.map((m) => ({ month: m.month, value: r2(Number(m.value)) })),
    byCategory: byCategory.map((x) => ({ name: x.name, value: r2(Number(x.value)) })),
    byVendor: byVendor.map((x) => ({ name: x.name, value: r2(Number(x.value)) })),
    recurring: recurringItems,
    recurringMonthlyUsd: r2(recurringItems.reduce((s, i) => s + (i.monthlyUsd ?? 0), 0)),
    recurringMissingRates: [...new Set(recurringItems.filter((i) => i.monthlyUsd === null).map((i) => i.currency))],
    upcoming: upcomingItems,
    upcomingUsd: r2(upcomingItems.reduce((s, i) => s + (i.amountUsd ?? 0), 0)),
    /** This month's budget for the department named after the area (Budgets module), if set. */
    monthBudget: line ? { month: budget.month, budget: line.budget, actual: line.actual, committed: line.committed, remaining: line.remaining } : null,
  };
}
