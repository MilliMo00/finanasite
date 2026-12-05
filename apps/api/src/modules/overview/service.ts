import { sql } from 'drizzle-orm';
import {
  addDays, bucketFor, bucketKeys, changePercent, Decimal, previousPeriod, type Period,
} from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { latestRates } from '../../lib/fx';
import { ensureOccurrences } from '../planning/recurring';
import { mrrNow } from '../customers/saas';
import { hasMetraCustomers, metraNow } from '../customers/metraSaas';
import { buildAlerts } from '../reports/alerts';
import { accountBalances, expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';

const UPCOMING_DAYS = 30;
const num = (v: string | number | null | undefined) => Number(v ?? 0);
type Row = Record<string, string | null>;

export type Metric<T = number> = { status: 'ok'; value: T } | { status: 'insufficient_data'; reason: string };
const ok = <T>(value: T): Metric<T> => ({ status: 'ok', value });
const insufficient = (reason: string): Metric<never> => ({ status: 'insufficient_data', reason });

export async function buildOverview(db: Db, org: string, period: Period, today: string) {
  const prev = previousPeriod(period);
  const bucket = bucketFor(period);
  const trunc = sql.raw(bucket === 'month' ? `'month'` : `'day'`);
  const rates = await latestRates(db, org);

  // ---- Period totals (current vs previous) ------------------------------------
  const [rev] = await db.execute<Row>(sql`
    select coalesce(sum(${signedRevenueUsd}) filter (where p.occurred_on >= ${period.from}), 0)::text as revenue,
           coalesce(sum(${signedRevenueUsd}) filter (where p.occurred_on < ${period.from}), 0)::text as prev_revenue,
           coalesce(sum(${feeUsd}) filter (where p.occurred_on >= ${period.from}), 0)::text as fees,
           coalesce(sum(${feeUsd}) filter (where p.occurred_on < ${period.from}), 0)::text as prev_fees,
           coalesce(sum(case when p.kind = 'refund' then p.amount_usd else 0 end) filter (where p.occurred_on >= ${period.from}), 0)::text as refunds
      from payments p
     where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on between ${prev.from} and ${period.to}`);
  const [exp] = await db.execute<Row>(sql`
    select coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on >= ${period.from}), 0)::text as expenses,
           coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on < ${period.from}), 0)::text as prev_expenses
      from expenses e
     where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on between ${prev.from} and ${period.to}`);
  const [counts] = await db.execute<Row>(sql`
    select (select count(*) from payments p where p.organization_id = ${org} and p.deleted_at is null)::text as payments,
           (select count(*) from expenses e where e.organization_id = ${org} and e.deleted_at is null)::text as expenses,
           (select count(*) from customers c where c.organization_id = ${org} and c.deleted_at is null)::text as customers,
           (select count(*) from customers c where c.organization_id = ${org} and c.deleted_at is null and c.status = 'active')::text as active_customers`);

  const revenue = num(rev!.revenue), prevRevenue = num(rev!.prev_revenue);
  const costs = num(exp!.expenses) + num(rev!.fees);
  const prevCosts = num(exp!.prev_expenses) + num(rev!.prev_fees);
  const profit = revenue - costs, prevProfit = prevRevenue - prevCosts;
  const hasAnyTransactions = num(counts!.payments) + num(counts!.expenses) > 0;

  // ---- Subscriptions → MRR / ARR -----------------------------------------------
  const mrr: Metric = await mrrNow(db, org, today);
  // METRA (prepaid): paying = topped up in the last 30 days; total = everyone who ever topped up.
  const metraCustomers = num(counts!.customers) === 0 && await hasMetraCustomers(db, org)
    ? await metraNow(db, org, today).then((m) => ({ value: m.paying, total: m.total, basis: 'metra' as const })) : null;

  // ---- Cash balance ---------------------------------------------------------------
  const accounts = await accountBalances(db, org);
  const active = accounts.filter((a) => a.isActive);
  const unvalued = active.filter((a) => a.balanceUsd === null);
  const cash: Metric = !active.length
    ? insufficient('Add your bank accounts and wallets under Finance')
    : unvalued.length
      ? insufficient(`Missing exchange rate for ${[...new Set(unvalued.map((a) => a.currency))].join(', ')}`)
      : ok(active.reduce((s, a) => s + num(a.balanceUsd), 0));

  // ---- Series -----------------------------------------------------------------------
  const revSeries = await db.execute<Row>(sql`
    select date_trunc(${trunc}, p.occurred_on)::date::text as k, sum(${signedRevenueUsd})::text as revenue, sum(${feeUsd})::text as fees
      from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on between ${period.from} and ${period.to}
     group by 1`);
  const expSeries = await db.execute<Row>(sql`
    select date_trunc(${trunc}, e.occurred_on)::date::text as k, sum(${signedExpenseUsd})::text as expenses
      from expenses e where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on between ${period.from} and ${period.to}
     group by 1`);
  const revBy = new Map(revSeries.map((r) => [r.k!, r]));
  const expBy = new Map(expSeries.map((r) => [r.k!, r]));
  const series = bucketKeys(period, bucket).map((k) => {
    const r = num(revBy.get(k)?.revenue);
    const c = num(expBy.get(k)?.expenses) + num(revBy.get(k)?.fees);
    return { period: k, revenue: round(r), expenses: round(c), profit: round(r - c) };
  });

  // ---- Breakdowns --------------------------------------------------------------------
  const byProduct = await db.execute<Row>(sql`
    select coalesce(pr.name, 'No product') as name, sum(${signedRevenueUsd})::text as value
      from payments p left join products pr on pr.id = p.product_id
     where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on between ${period.from} and ${period.to}
     group by 1 having sum(${signedRevenueUsd}) <> 0 order by sum(${signedRevenueUsd}) desc`);
  const byCategory = await db.execute<Row>(sql`
    select coalesce(c.name, 'Uncategorized') as name, sum(${signedExpenseUsd})::text as value
      from expenses e left join categories c on c.id = e.category_id
     where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on between ${period.from} and ${period.to}
     group by 1 having sum(${signedExpenseUsd}) <> 0 order by sum(${signedExpenseUsd}) desc`);
  const expensesByCategory = byCategory.map((r) => ({ name: r.name!, value: round(num(r.value)) }));
  if (num(rev!.fees) > 0) expensesByCategory.push({ name: 'Payment fees', value: round(num(rev!.fees)) });
  expensesByCategory.sort((a, b) => b.value - a.value);

  // ---- Customer growth ------------------------------------------------------------------
  // METRA customers have no records here: a customer appears with their first top-up.
  const firstTopups = sql`(select metra_user_id, min(occurred_at)::date as d from metra_topups where organization_id = ${org} group by 1)`;
  const custRows = metraCustomers
    ? await db.execute<Row>(sql`select date_trunc(${trunc}, f.d)::date::text as k, count(*)::text as n from ${firstTopups} f
        where f.d between ${period.from} and ${period.to} group by 1`)
    : await db.execute<Row>(sql`
    select date_trunc(${trunc}, coalesce(registered_on, created_at::date))::date::text as k, count(*)::text as n
      from customers where organization_id = ${org} and deleted_at is null
       and coalesce(registered_on, created_at::date) between ${period.from} and ${period.to}
     group by 1`);
  const [custBase] = metraCustomers
    ? await db.execute<Row>(sql`select count(*)::text as n from ${firstTopups} f where f.d < ${period.from}`)
    : await db.execute<Row>(sql`
    select count(*)::text as n from customers where organization_id = ${org} and deleted_at is null
       and coalesce(registered_on, created_at::date) < ${period.from}`);
  const newBy = new Map(custRows.map((r) => [r.k!, num(r.n)]));
  let running = num(custBase!.n);
  const customerGrowth = bucketKeys(period, bucket).map((k) => {
    const n = newBy.get(k) ?? 0;
    running += n;
    return { period: k, newCustomers: n, totalCustomers: running };
  });

  // ---- Upcoming payments (next 30 days): planned + expected recurring ----------------------
  const horizon = addDays(today, UPCOMING_DAYS);
  const planned = await db.execute<Row>(sql`
    select id, description as name, amount::text, currency, due_on::text as due, status
      from planned_expenses where organization_id = ${org} and deleted_at is null
       and status in ('planned','approved','due') and due_on <= ${horizon}
     order by due_on`);
  await ensureOccurrences(db, org, today);
  const recurring = await db.execute<Row>(sql`
    select o.id, re.name, o.amount::text, o.currency, o.due_on::text as due
      from recurring_expense_occurrences o
      join recurring_expenses re on re.id = o.recurring_expense_id and re.deleted_at is null
     where o.organization_id = ${org} and o.status = 'expected' and o.due_on <= ${horizon}
     order by o.due_on`);
  const toUsd = (amount: string, currency: string) => {
    const r = rates.get(currency);
    return r ? round(num(new Decimal(amount).times(r).toFixed(2))) : null;
  };
  const upcoming = [
    ...planned.map((p) => ({
      kind: 'planned' as const, id: p.id!, name: p.name!, dueOn: p.due!, amount: p.amount!, currency: p.currency!,
      amountUsd: toUsd(p.amount!, p.currency!), overdue: p.due! < today, status: p.status!,
    })),
    ...recurring.map((r) => ({
      kind: 'recurring' as const, id: r.id!, name: r.name!, dueOn: r.due!, amount: r.amount!, currency: r.currency!,
      amountUsd: toUsd(r.amount!, r.currency!), overdue: r.due! < today, status: 'expected',
    })),
  ].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const upcomingTotal = upcoming.filter((u) => !u.overdue).reduce((s, u) => s + (u.amountUsd ?? 0), 0);

  // ---- Recent transactions -----------------------------------------------------------------
  const recent = await db.execute<Row>(sql`
    (select 'income' as type, p.id, p.occurred_on::text as date, coalesce(p.description, c.name, 'Payment') as description,
            case when p.kind = 'refund' then -p.amount_usd else p.amount_usd end::text as amount_usd, p.status::text as status, p.created_at
       from payments p left join customers c on c.id = p.customer_id
      where p.organization_id = ${org} and p.deleted_at is null
      order by p.occurred_on desc, p.created_at desc limit 8)
    union all
    (select 'expense', e.id, e.occurred_on::text, e.description,
            case when e.kind = 'refund' then e.amount_usd else -e.amount_usd end::text, e.status::text, e.created_at
       from expenses e where e.organization_id = ${org} and e.deleted_at is null
      order by e.occurred_on desc, e.created_at desc limit 8)
    order by date desc, created_at desc limit 8`);

  // ---- What makes up the period's numbers (shown when a KPI card is opened) -----------------
  const topExpenses = await db.execute<Row>(sql`
    select e.occurred_on::text as date, e.description, coalesce(c.name, 'Uncategorized') as category, (${signedExpenseUsd})::text as usd
      from expenses e left join categories c on c.id = e.category_id
     where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on between ${period.from} and ${period.to}
     order by abs(e.amount_usd) desc limit 8`);
  const [payStats] = await db.execute<Row>(sql`
    select count(*) filter (where p.kind = 'payment')::text as n, coalesce(max(p.amount_usd) filter (where p.kind = 'payment'), 0)::text as max
      from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on between ${period.from} and ${period.to}`);

  // ---- Alerts (shared with /api/alerts) ------------------------------------------------------
  const alerts = await buildAlerts(db, org, today);

  const margin: Metric = revenue > 0 ? ok((profit / revenue) * 100) : insufficient('No revenue in this period');

  return {
    period, previousPeriod: prev, bucket, today,
    hasAnyTransactions,
    kpis: {
      revenue: { value: round(revenue), change: changePercent(revenue, prevRevenue), refunds: round(num(rev!.refunds)), payments: num(payStats!.n), largest: round(num(payStats!.max)), previous: round(prevRevenue) },
      expenses: { value: round(costs), change: changePercent(costs, prevCosts), paymentFees: round(num(rev!.fees)), previous: round(prevCosts) },
      netProfit: { value: round(profit), change: changePercent(profit, prevProfit), previous: round(prevProfit) },
      profitMargin: margin,
      mrr,
      arr: mrr.status === 'ok' ? ok(round(mrr.value * 12)) : mrr,
      activeCustomers: metraCustomers ?? { value: num(counts!.active_customers), total: num(counts!.customers) },
      cashBalance: cash,
      upcomingExpenses: { value: round(upcomingTotal), days: UPCOMING_DAYS, count: upcoming.filter((u) => !u.overdue).length },
    },
    series,
    revenueByProduct: byProduct.map((r) => ({ name: r.name!, value: round(num(r.value)) })),
    expensesByCategory,
    customerGrowth,
    previousPeriodRange: prev,
    topExpenses: topExpenses.map((r) => ({ date: r.date!, description: r.description!, category: r.category!, amountUsd: round(num(r.usd)) })),
    cashAccounts: active.map((a) => ({ name: a.name, currency: a.currency, balance: a.balance, balanceUsd: a.balanceUsd === null ? null : round(num(a.balanceUsd)) })),
    recentTransactions: recent.map((r) => ({ type: r.type!, id: r.id!, date: r.date!, description: r.description!, amountUsd: num(r.amount_usd), status: r.status! })),
    upcoming: upcoming.slice(0, 12),
    alerts,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
