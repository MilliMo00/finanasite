import { sql } from 'drizzle-orm';
import { addMonths, resolvePeriod, startOfMonth, todayISO } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { buildFinTable } from '../overview/fintable';
import { buildAiEconomics } from '../overview/aiEconomics';
import { buildMetraUsers } from '../metra/users';
import { buildForecast } from '../planning/forecast';
import { accountBalances, expenseRowCond, signedExpenseUsd } from '../finance/ledger';
import { buildMetrics } from '../growth/metrics';

/**
 * Everything the assistant knows about the business, as one JSON document built from the hub's
 * own records. Aggregates only: no customer e-mails or user lists leave the server.
 */
export async function buildSnapshot(db: Db, org: string, today = todayISO()) {
  const lastMonth = { from: addMonths(startOfMonth(today), -1), to: addMonths(startOfMonth(today), 0) };
  lastMonth.to = new Date(Date.parse(lastMonth.to) - 86_400_000).toISOString().slice(0, 10);
  const [fin, aiThisMonth, aiLastMonth, ai30, users, forecast, accounts, team, partners, recurring, growth, strategies] = await Promise.all([
    buildFinTable(db, org, today),
    buildAiEconomics(db, org, resolvePeriod('month', today), today),
    buildAiEconomics(db, org, lastMonth, today),
    buildAiEconomics(db, org, resolvePeriod('30d', today), today),
    buildMetraUsers(db, org, today),
    buildForecast(db, org, 12, today),
    accountBalances(db, org),
    db.execute<Record<string, unknown>>(sql`
      select e.full_name as name, e.role_title as role, e.employment_type as type, e.status,
             e.compensation_amount::text as pay, e.compensation_currency as currency, e.pay_interval as interval,
             e.profit_share_percent::text as profit_share_pct, e.profit_share_min_mrr::text as profit_share_min_mrr,
             e.start_on::text as start_on, d.name as department
        from employees e left join departments d on d.id = e.department_id
       where e.organization_id = ${org} and e.deleted_at is null order by e.status, e.full_name`),
    db.execute<Record<string, unknown>>(sql`
      select name, share_percent::text as share_pct, is_active from partners where organization_id = ${org} and deleted_at is null`),
    db.execute<Record<string, unknown>>(sql`
      select r.name, r.amount::text as amount, r.currency, r.billing_interval as interval, r.status,
             r.next_payment_on::text as next_payment_on, c.name as category
        from recurring_expenses r left join categories c on c.id = r.category_id
       where r.organization_id = ${org} and r.deleted_at is null order by r.name`),
    buildMetrics(db, org, resolvePeriod('30d', today), today),
    db.execute<Record<string, unknown>>(sql`
      select c.name, c.platform as channel, c.status, c.start_on::text, c.end_on::text, c.budget_usd::text as budget, c.notes as strategy,
             c.outcome, c.conclusion,
             (select coalesce(sum(${signedExpenseUsd}), 0)::text from expenses e where e.campaign_id = c.id and ${expenseRowCond}) as spent_usd,
             (select json_agg(json_build_object('on', r.observed_on, 'audience', r.audience, 'signups', r.signups, 'paying', r.paying, 'revenue', r.revenue_usd, 'note', r.note) order by r.observed_on)
                from campaign_results r where r.campaign_id = c.id and r.deleted_at is null) as results
        from campaigns c where c.organization_id = ${org} and c.deleted_at is null order by c.start_on desc nulls last`),
  ]);
  const ai = ({ period, revenue, cost, net, markup, parts, rent, boosts, product, providers }: Awaited<ReturnType<typeof buildAiEconomics>>) =>
    ({ period, paidForAi: revenue, aiCost: cost, netOnAi: net, aiMarkup: markup, aiParts: parts, platformRent: rent, boosts, earnedOnProduct: product, aiCostByProvider: providers });
  const base = forecast.scenarios.base;
  return {
    today,
    currency: 'USD',
    financialTableByMonth: fin.months.map(({ spending, ...m }) => ({ ...m, customerSpendingByProduct: spending })),
    financialTableTotals: fin.totals,
    monthEndBalances: fin.balances,
    productEarnings: { thisMonth: ai(aiThisMonth), lastMonth: ai(aiLastMonth), last30Days: ai(ai30), byMonth: aiThisMonth.months },
    users: { totals: users.totals, departments: users.departments, dailyLast60: users.daily, aiModelsLast30Days: users.models },
    accounts: accounts.filter((a) => a.isActive).map((a) => ({ name: a.name, type: a.type, currency: a.currency, balance: a.balance, balanceUsd: a.balanceUsd })),
    growth: {
      note: 'From METRA: sign-ups by registration day (deposited / active are as of the last sync), and the teams\' traffic (their revenue is theirs; METRA earns the per-lead charge traffic_leads). Traffic billing started 2026-12-13; traffic is counted from then.',
      available: growth.available,
      last30Days: { signups: growth.signups.current, previous30Days: growth.signups.previous, newPayingUsers: growth.signups.firstPayments, traffic: growth.traffic.current, metraEarnedOnTraffic: growth.traffic.metraEarns.current },
      signupCohortsByMonth: growth.signups.cohorts,
      trafficByMonth: growth.traffic.byMonth,
    },
    marketingStrategies: [...strategies],
    team: [...team],
    partners: [...partners],
    recurringExpenses: [...recurring],
    forecastBaseScenario: {
      note: 'The hub\'s own projection from recent months; assumptions are editable on the Forecast page.',
      assumptions: base.assumptions, summary: base.summary,
      months: base.months, startingCash: forecast.baseline.startingCash, historyMonths: forecast.baseline.historyMonths, warnings: forecast.warnings,
    },
  };
}
