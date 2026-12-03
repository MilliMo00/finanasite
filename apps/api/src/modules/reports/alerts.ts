/**
 * Financial alerts: derived from the records on every request (nothing stored), so an alert
 * disappears as soon as its cause is fixed. Each alert has a stable `code` + `params`; the UI
 * turns them into text in the user's language. Thresholds are listed in ALERT_RULES.
 */
import { sql } from 'drizzle-orm';
import { addDays, addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { accountBalances, expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { latestRates } from '../../lib/fx';
import { ensureOccurrences } from '../planning/recurring';
import { budgetMonth } from '../planning/budgets';
import { buildForecast } from '../planning/forecast';
import { buildSaas } from '../customers/saas';

export type AlertLevel = 'critical' | 'warning' | 'info';
export interface Alert {
  code: string;
  level: AlertLevel;
  params: Record<string, string | number>;
  /** App path where the user can act on it. */
  link: string;
}

export const ALERT_RULES = {
  /** Income still pending after this many days. */
  pendingDays: 7,
  /** Cash runway: critical below this many months, warning below `runwayWarnMonths`. */
  runwayCriticalMonths: 3,
  runwayWarnMonths: 6,
  /** Revenue drop: last complete month below this share of the previous 3 months' average. */
  revenueDropRatio: 0.8,
  /** Expense spike: a category's last complete month ≥ ratio × its previous 3-month average and ≥ minUsd more. */
  spikeRatio: 1.5,
  spikeMinUsd: 200,
  /** Churn: last complete month ≥ ratio × average of the 3 months before and at least minPct. */
  churnRatio: 1.5,
  churnMinPct: 5,
} as const;

const LEVEL_ORDER: Record<AlertLevel, number> = { critical: 0, warning: 1, info: 2 };
const n = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
type Row = Record<string, string | null>;

export async function buildAlerts(db: Db, org: string, today = todayISO()): Promise<Alert[]> {
  await ensureOccurrences(db, org, today);
  const alerts: Alert[] = [];
  const push = (code: string, level: AlertLevel, link: string, params: Alert['params'] = {}) => alerts.push({ code, level, link, params });
  const thisMonth = startOfMonth(today);
  const lastMonth = addMonths(thisMonth, -1);
  const basisFrom = addMonths(thisMonth, -4); // 3 months before last month

  const [balances, rates, budget, forecast, saas] = await Promise.all([
    accountBalances(db, org), latestRates(db, org), budgetMonth(db, org, thisMonth.slice(0, 7)),
    buildForecast(db, org, 12, today).catch(() => null), buildSaas(db, org, 6, today).catch(() => null),
  ]);

  // ---- Cash -----------------------------------------------------------------------------------
  for (const a of balances.filter((x) => x.isActive && Number(x.balance) < 0)) {
    push('negative_balance', 'critical', '/finance', { account: a.name, amount: a.balance, currency: a.currency });
  }
  const unvalued = [...new Set(balances.filter((a) => a.isActive && !rates.get(a.currency)).map((a) => a.currency))];
  if (unvalued.length) push('missing_rates', 'warning', '/finance', { currencies: unvalued.join(', ') });

  const base = forecast?.scenarios.base;
  if (base && forecast!.baseline.cashKnown && base.summary.cashRunsOutIn) {
    const months = base.months.findIndex((m) => m.month === base.summary.cashRunsOutIn) + 1;
    if (months <= ALERT_RULES.runwayWarnMonths) {
      push('cash_runway', months <= ALERT_RULES.runwayCriticalMonths ? 'critical' : 'warning', '/forecast', { month: base.summary.cashRunsOutIn, months });
    }
  }

  // ---- Payments due ---------------------------------------------------------------------------
  const [overdue] = await db.execute<Row>(sql`
    select (select count(*) from recurring_expense_occurrences o join recurring_expenses re on re.id = o.recurring_expense_id and re.deleted_at is null
             where o.organization_id = ${org} and o.status = 'expected' and o.due_on < ${today})::text as recurring,
           (select string_agg(name, ', ') from (select distinct re.name from recurring_expense_occurrences o join recurring_expenses re on re.id = o.recurring_expense_id and re.deleted_at is null
             where o.organization_id = ${org} and o.status = 'expected' and o.due_on < ${today} order by 1 limit 3) x) as recurring_names,
           (select count(*) from planned_expenses p where p.organization_id = ${org} and p.deleted_at is null
             and p.status in ('planned','approved','due') and p.due_on < ${today})::text as planned,
           (select string_agg(name, ', ') from (select p.description as name from planned_expenses p where p.organization_id = ${org} and p.deleted_at is null
             and p.status in ('planned','approved','due') and p.due_on < ${today} order by p.due_on limit 3) x) as planned_names,
           (select count(*) from payments where organization_id = ${org} and deleted_at is null and kind = 'payment'
             and status = 'pending' and occurred_on < ${addDays(today, -ALERT_RULES.pendingDays)})::text as pending,
           (select coalesce(sum(amount_usd), 0) from payments where organization_id = ${org} and deleted_at is null and kind = 'payment'
             and status = 'pending' and occurred_on < ${addDays(today, -ALERT_RULES.pendingDays)})::text as pending_usd`);
  if (n(overdue!.recurring)) push('overdue_recurring', 'critical', '/recurring', { count: n(overdue!.recurring), names: overdue!.recurring_names ?? '' });
  if (n(overdue!.planned)) push('overdue_planned', 'warning', '/planned', { count: n(overdue!.planned), names: overdue!.planned_names ?? '' });
  if (n(overdue!.pending)) push('pending_income', 'warning', '/income', { count: n(overdue!.pending), amount: r2(n(overdue!.pending_usd)), days: ALERT_RULES.pendingDays });

  // ---- Budgets (this month) ---------------------------------------------------------------------
  for (const l of budget.lines) {
    if (l.budget === null || l.budget <= 0) continue;
    if (l.actual > l.budget) push('budget_over', 'warning', '/budgets', { department: l.name, spent: l.actual, budget: l.budget });
    else if (l.projected > l.budget) push('budget_projected_over', 'info', '/budgets', { department: l.name, projected: l.projected, budget: l.budget });
  }

  // ---- Trends (complete months only) ------------------------------------------------------------
  const monthly = await db.execute<Row>(sql`
    with months as (select generate_series(${basisFrom}::date, ${lastMonth}::date, interval '1 month')::date as m),
    r as (select date_trunc('month', p.occurred_on)::date as m, sum(${signedRevenueUsd}) as rev, sum(${feeUsd}) as fees
            from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on >= ${basisFrom} and p.occurred_on < ${thisMonth} group by 1),
    e as (select date_trunc('month', e.occurred_on)::date as m, sum(${signedExpenseUsd}) as v
            from expenses e where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on >= ${basisFrom} and e.occurred_on < ${thisMonth} group by 1)
    select months.m::text as month, coalesce(r.rev, 0)::text as revenue, (coalesce(e.v, 0) + coalesce(r.fees, 0))::text as costs
      from months left join r on r.m = months.m left join e on e.m = months.m order by 1`);
  const last = monthly.at(-1)!;
  const prior = monthly.slice(0, -1).map((m) => n(m.revenue));
  const profitLast = n(last.revenue) - n(last.costs);
  if ((n(last.revenue) > 0 || n(last.costs) > 0) && profitLast < 0) {
    push('loss_last_month', 'warning', '/reports', { month: lastMonth, loss: r2(-profitLast) });
  }
  if (prior.length === 3 && prior.every((v) => v > 0)) {
    const avg = prior.reduce((s, v) => s + v, 0) / 3;
    if (n(last.revenue) < avg * ALERT_RULES.revenueDropRatio) {
      push('revenue_drop', 'warning', '/reports', { month: lastMonth, revenue: r2(n(last.revenue)), average: r2(avg), dropPct: r2((1 - n(last.revenue) / avg) * 100) });
    }
  }

  const spikes = await db.execute<Row>(sql`
    with x as (
      select coalesce(e.category_id::text, '') as cat, coalesce(c.name, 'Uncategorized') as name,
             sum(${signedExpenseUsd}) filter (where e.occurred_on >= ${lastMonth}) as last,
             coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on < ${lastMonth}), 0) / 3 as avg
        from expenses e left join categories c on c.id = e.category_id
       where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on >= ${basisFrom} and e.occurred_on < ${thisMonth}
       group by 1, 2)
    select name, last::text, avg::text from x
     where avg > 0 and last >= avg * ${ALERT_RULES.spikeRatio} and last - avg >= ${ALERT_RULES.spikeMinUsd}
     order by last - avg desc limit 3`);
  for (const s of spikes) push('expense_spike', 'warning', '/expenses', { category: s.name!, month: lastMonth, spent: r2(n(s.last)), average: r2(n(s.avg)) });

  if (saas) {
    const complete = saas.series.filter((m) => !m.partial);
    const lastS = complete.at(-1);
    const before = complete.slice(-4, -1).map((m) => m.customerChurnPct).filter((v): v is number => v !== null);
    if (lastS?.customerChurnPct != null && before.length) {
      const avg = before.reduce((s, v) => s + v, 0) / before.length;
      if (lastS.customerChurnPct >= ALERT_RULES.churnMinPct && lastS.customerChurnPct >= avg * ALERT_RULES.churnRatio) {
        push('churn_up', 'warning', '/saas', { month: lastS.month, churnPct: r2(lastS.customerChurnPct), average: r2(avg), lost: lastS.churnedCustomers });
      }
    }
  }

  // ---- Partners -------------------------------------------------------------------------------
  const [p] = await db.execute<Row>(sql`
    select (select count(*) from distributions where organization_id = ${org} and deleted_at is null and status = 'approved')::text as unpaid,
           (select coalesce(sum(distributable_usd), 0) from distributions where organization_id = ${org} and deleted_at is null and status = 'approved')::text as unpaid_usd,
           (select count(*) from partners where organization_id = ${org} and deleted_at is null and is_active)::text as partners,
           (select coalesce(sum(share_percent), 0) from partners where organization_id = ${org} and deleted_at is null and is_active)::text as shares`);
  if (n(p!.unpaid)) push('distribution_unpaid', 'info', '/partners', { count: n(p!.unpaid) });
  if (n(p!.partners) && Math.abs(n(p!.shares) - 100) > 0.0001) push('shares_not_100', 'info', '/partners', { total: r2(n(p!.shares)) });

  return alerts.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}
