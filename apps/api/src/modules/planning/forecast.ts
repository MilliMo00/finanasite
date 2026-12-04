import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { FORECAST_HORIZONS, FORECAST_SCENARIOS, forecastOverridesSchema, type ForecastScenario } from '@metra/shared';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { addMonthsKey, averageChurnPct, projectForecast, scenarioDefaults, summarize, type ForecastAssumptions } from '@metra/analytics-engine';
import { latestRates } from '../../lib/fx';
import { hasMetraCustomers, metraNow, metraSeries } from '../customers/metraSaas';
import type { Db } from '../../db/client';
import { forecastAssumptions } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, updateAudited } from '../../lib/audited';
import { accountBalances, expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { ensureOccurrences, recurringByMonth } from './recurring';
import { plannedByMonth } from './planned';

type Row = Record<string, string | null>;
type Source = 'data' | 'default';
const r2 = (n: number) => Math.round(n * 100) / 100;
const HISTORY_MONTHS = 3;
const monthDiff = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * Data-derived starting assumptions. Averages use the last 3 complete months (or fewer if the
 * business is younger). Expenses already covered by recurring schedules or planned items are
 * excluded from marketing / salaries / other costs so they are not counted twice.
 */
async function deriveBaseline(db: Db, org: string, today: string) {
  const thisMonth = startOfMonth(today);
  const windowFrom = addMonths(thisMonth, -HISTORY_MONTHS);
  const windowTo = addMonths(thisMonth, 0); // exclusive

  const [first] = await db.execute<Row>(sql`
    select least(
      (select min(p.occurred_on) from payments p where p.organization_id = ${org} and ${revenueRowCond}),
      (select min(e.occurred_on) from expenses e where e.organization_id = ${org} and ${expenseRowCond}))::text as d`);
  const firstMonth = first?.d ? startOfMonth(first.d) : null;
  const from = firstMonth && firstMonth > windowFrom ? firstMonth : windowFrom;
  const months = firstMonth && firstMonth < windowTo
    ? monthDiff(from, windowTo)
    : 0;

  const [rev] = await db.execute<Row>(sql`
    select coalesce(sum(${signedRevenueUsd}), 0)::text as revenue, coalesce(sum(${feeUsd}), 0)::text as fees
      from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on >= ${from} and p.occurred_on < ${windowTo}`);
  const monthly = await db.execute<Row>(sql`
    select date_trunc('month', p.occurred_on)::date::text as m, sum(${signedRevenueUsd})::text as v
      from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on >= ${from} and p.occurred_on < ${windowTo}
     group by 1 order by 1`);
  const [costs] = await db.execute<Row>(sql`
    select coalesce(sum(${signedExpenseUsd}) filter (where lower(d.name) = 'marketing'), 0)::text as marketing,
           coalesce(sum(${signedExpenseUsd}) filter (where lower(d.name) = 'team' or (d.name is null and lower(coalesce(c.name, '')) = 'team')), 0)::text as team,
           coalesce(sum(${signedExpenseUsd}) filter (where lower(c.name) = 'ai'), 0)::text as ai,
           coalesce(sum(${signedExpenseUsd}) filter (where (d.name is null or lower(d.name) not in ('marketing','team')) and lower(coalesce(c.name, '')) not in ('ai', 'team')), 0)::text as other
      from expenses e left join departments d on d.id = e.department_id left join categories c on c.id = e.category_id
     where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on >= ${from} and e.occurred_on < ${windowTo}
       and not exists (select 1 from recurring_expense_occurrences o where o.expense_id = e.id)
       and not exists (select 1 from planned_expenses pe where pe.expense_id = e.id)`);
  const [cust] = await db.execute<Row>(sql`
    select count(*) filter (where status = 'active')::text as active,
           count(*) filter (where coalesce(registered_on, created_at::date) >= ${from} and coalesce(registered_on, created_at::date) < ${windowTo})::text as new_customers,
           count(*) filter (where churned_on >= ${from} and churned_on < ${windowTo})::text as churned
      from customers where organization_id = ${org} and deleted_at is null`);

  const n = Math.max(months, 1);
  const revenue = Number(rev!.revenue);
  const avgRevenue = months ? revenue / n : 0;
  const active = Number(cust!.active);
  const values = monthly.map((m) => Number(m.v));
  let growth: number | null = null;
  if (values.length >= 2 && values[0]! > 0 && values.at(-1)! > 0) {
    growth = (Math.pow(values.at(-1)! / values[0]!, 1 / (values.length - 1)) - 1) * 100;
    growth = Math.max(-50, Math.min(100, growth));
  }
  const churnBase = active + Number(cust!.churned);
  let useCustomers = active > 0 && avgRevenue > 0;
  let customers = { start: active, newPerMonth: r2(Number(cust!.new_customers) / n), churn: churnBase > 0 && months ? r2((Number(cust!.churned) / n / churnBase) * 100) : 0, arpu: useCustomers ? r2(avgRevenue / active) : 0, churnFromData: Number(cust!.churned) > 0 };
  // METRA (prepaid): customers are METRA users who top up. Returning users offset the ones who paused,
  // so churn here is net: (lost − returning) ÷ paying at the start of the month.
  if (active === 0 && months > 0 && await hasMetraCustomers(db, org)) {
    const basis = (await metraSeries(db, org, Array.from({ length: months }, (_, i) => addMonths(from, i)), today)).filter((m) => !m.partial);
    const now = await metraNow(db, org, today);
    const net = basis.map((m) => ({ ...m, churnedCustomers: Math.max(0, m.churnedCustomers - m.reactivatedCustomers) }));
    const churn = averageChurnPct(net).value;
    if (now.paying > 0 && now.mrr > 0) {
      useCustomers = true;
      customers = {
        start: now.paying, newPerMonth: r2(basis.reduce((s, m) => s + m.newCustomers, 0) / Math.max(basis.length, 1)),
        churn: churn === null ? 0 : r2(churn), arpu: r2(now.mrr / now.paying), churnFromData: churn !== null,
      };
    }
  }
  // Salaries: what the active team is agreed to be paid (Team page), when known; else past Team spending.
  const team = await db.execute<Row>(sql`
    select compensation_amount::text as amount, compensation_currency as cur, pay_interval as iv from employees
     where organization_id = ${org} and deleted_at is null and status = 'active' and compensation_amount is not null and pay_interval is not null`);
  const rates = await latestRates(db, org);
  const per = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, annual: 1 / 12 } as Record<string, number>;
  const committed = team.reduce((s, e) => s + Number(e.amount) * (per[e.iv!] ?? 0) * Number(e.cur === 'USD' ? 1 : rates.get(e.cur!) ?? 0), 0);
  const shares = await db.execute<Row>(sql`
    select full_name as name, profit_share_percent::text as pct, profit_share_min_mrr::text as min from employees
     where organization_id = ${org} and deleted_at is null and status = 'active' and profit_share_percent > 0`);
  const profitShares = shares.map((s) => ({ name: s.name!, pct: Number(s.pct), minRevenue: s.min === null ? null : Number(s.min) }));

  const accounts = await accountBalances(db, org);
  const activeAcc = accounts.filter((a) => a.isActive);
  const cashKnown = activeAcc.length > 0 && activeAcc.every((a) => a.balanceUsd !== null);
  const startingCash = r2(activeAcc.reduce((s, a) => s + Number(a.balanceUsd ?? 0), 0));

  const has = months > 0;
  const assumptions: ForecastAssumptions = {
    revenueModel: useCustomers ? 'customers' : 'growth',
    startingCustomers: customers.start,
    newCustomersPerMonth: customers.newPerMonth,
    churnRatePct: customers.churn,
    arpu: customers.arpu,
    baseMonthlyRevenue: r2(avgRevenue),
    revenueGrowthPct: growth === null ? 0 : r2(growth),
    feeRatePct: revenue > 0 ? r2((Number(rev!.fees) / revenue) * 100) : 0,
    aiCostPct: revenue > 0 ? Math.min(100, r2((Number(costs!.ai) / revenue) * 100)) : 0,
    marketingMonthly: r2(Number(costs!.marketing) / n),
    salariesMonthly: committed > 0 ? r2(committed) : r2(Number(costs!.team) / n),
    otherCostsMonthly: r2(Number(costs!.other) / n),
    costGrowthPct: 0,
    includeRecurring: true,
    includePlanned: true,
  };
  const sources: Record<keyof ForecastAssumptions, Source> = {
    revenueModel: 'data',
    startingCustomers: 'data',
    newCustomersPerMonth: has ? 'data' : 'default',
    churnRatePct: has && customers.churnFromData ? 'data' : 'default',
    arpu: useCustomers ? 'data' : 'default',
    baseMonthlyRevenue: has ? 'data' : 'default',
    revenueGrowthPct: growth === null ? 'default' : 'data',
    feeRatePct: revenue > 0 ? 'data' : 'default',
    aiCostPct: revenue > 0 ? 'data' : 'default',
    marketingMonthly: has ? 'data' : 'default',
    salariesMonthly: has || committed > 0 ? 'data' : 'default',
    otherCostsMonthly: has ? 'data' : 'default',
    costGrowthPct: 'default',
    includeRecurring: 'default',
    includePlanned: 'default',
  };
  return { assumptions, sources, historyMonths: months, historyFrom: from, startingCash, cashKnown, profitShares };
}

/** Actual monthly results for the chart (last 6 months incl. the current, partial one). */
async function actuals(db: Db, org: string, today: string) {
  const from = addMonths(startOfMonth(today), -5);
  const rows = await db.execute<Row>(sql`
    with months as (select generate_series(${from}::date, date_trunc('month', ${today}::date), interval '1 month')::date as m),
    r as (select date_trunc('month', p.occurred_on)::date as m, sum(${signedRevenueUsd}) as rev, sum(${feeUsd}) as fees
            from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on >= ${from} group by 1),
    e as (select date_trunc('month', e.occurred_on)::date as m, sum(${signedExpenseUsd}) as v
            from expenses e where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on >= ${from} group by 1)
    select months.m::text as month, coalesce(r.rev, 0)::text as revenue, (coalesce(e.v, 0) + coalesce(r.fees, 0))::text as costs
      from months left join r on r.m = months.m left join e on e.m = months.m order by months.m`);
  const current = startOfMonth(today);
  return rows.map((r) => {
    const revenue = r2(Number(r.revenue)), costs = r2(Number(r.costs));
    return { month: r.month!, revenue, costs, profit: r2(revenue - costs), partial: r.month === current };
  });
}

type ScenarioResult = {
  assumptions: ForecastAssumptions; defaults: ForecastAssumptions; overrides: Partial<ForecastAssumptions>;
  months: ReturnType<typeof projectForecast>; summary: ReturnType<typeof summarize>;
};

export async function buildForecast(db: Db, org: string, horizon: number, today = todayISO()) {
  await ensureOccurrences(db, org, today);
  const startMonth = addMonths(startOfMonth(today), 1);
  const endMonth = addMonthsKey(startMonth, horizon - 1);
  const endDate = addMonths(endMonth, 1);
  const [baseline, recurring, planned, history, stored] = await Promise.all([
    deriveBaseline(db, org, today),
    recurringByMonth(db, org, startMonth, endDate),
    plannedByMonth(db, org, startMonth, endDate),
    actuals(db, org, today),
    db.select().from(forecastAssumptions).where(eq(forecastAssumptions.organizationId, org)),
  ]);
  const scenarios = Object.fromEntries(FORECAST_SCENARIOS.map((s) => {
    const defaults = scenarioDefaults(baseline.assumptions, s);
    const overrides = forecastOverridesSchema.safeParse(stored.find((x) => x.scenario === s)?.assumptions ?? {});
    const ov = overrides.success ? overrides.data : {};
    const assumptions = { ...defaults, ...ov } as ForecastAssumptions;
    const months = projectForecast({ assumptions, startMonth, months: horizon, startingCash: baseline.startingCash, recurringByMonth: recurring, plannedByMonth: planned, profitShares: baseline.profitShares });
    return [s, { assumptions, defaults, overrides: ov, months, summary: summarize(months) }];
  })) as Record<ForecastScenario, ScenarioResult>;

  const warnings: string[] = [];
  if (baseline.historyMonths === 0) warnings.push('No complete month of history yet — starting values are zero. Enter your own assumptions to model the future.');
  else if (baseline.historyMonths < HISTORY_MONTHS) warnings.push(`Starting values are based on only ${baseline.historyMonths} complete month${baseline.historyMonths > 1 ? 's' : ''} of data.`);
  const growth = baseline.assumptions.revenueGrowthPct;
  if (baseline.historyMonths > 0 && Math.abs(growth) >= 10) {
    warnings.push(`Revenue changed by ${growth > 0 ? '+' : ''}${growth}% per month on average recently. Compounded over many months this grows quickly — check the growth assumption, especially for long horizons.`);
  }
  if (!baseline.cashKnown) warnings.push('Starting cash is unknown (no accounts, or a currency without an exchange rate). Cash projections start from $0.');

  return {
    today, horizon, startMonth,
    baseline: { profitShares: baseline.profitShares, sources: baseline.sources, historyMonths: baseline.historyMonths, historyFrom: baseline.historyFrom, startingCash: baseline.startingCash, cashKnown: baseline.cashKnown },
    actuals: history, scenarios, warnings,
  };
}

export default async function forecastRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);

  app.get('/', async (req) => {
    const q = z.object({ horizon: z.coerce.number().refine((h) => (FORECAST_HORIZONS as readonly number[]).includes(h), 'Use 3, 6, 12, 24 or 36').default(12) }).parse(req.query);
    return buildForecast(db, req.auth!.organizationId, q.horizon);
  });

  /** Replace the user's overrides for one scenario (empty object = back to data-derived defaults). */
  app.put('/assumptions/:scenario', { preHandler: app.requireRole(...WRITE_ROLES) }, async (req) => {
    const { scenario } = z.object({ scenario: z.enum(FORECAST_SCENARIOS) }).parse(req.params);
    const overrides = forecastOverridesSchema.parse(req.body);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(forecastAssumptions).where(and(eq(forecastAssumptions.organizationId, org), eq(forecastAssumptions.scenario, scenario)));
      if (row) await updateAudited(tx, forecastAssumptions, row, { assumptions: overrides }, auditCtx(req), 'forecast_assumptions');
      else await insertAudited(tx, forecastAssumptions, { organizationId: org, scenario, assumptions: overrides }, auditCtx(req), 'forecast_assumptions');
    });
    return { ok: true };
  });
}
