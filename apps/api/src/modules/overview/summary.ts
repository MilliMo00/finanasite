import { sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { DbOrTx } from '../../db/client';
import { monthList } from '../reports/statements';
import { expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';

/**
 * Results since the first record, month by month, as a step-by-step bridge:
 *
 *   revenue − AI − payment fees            = gross profit   (what the product itself earns)
 *   gross − servers & tools − marketing − other = profit before salaries
 *   − salaries & bonuses                   = net profit     (same as P&L / Overview)
 *
 * Groups: TriBit withdrawal fees (Banking fees) count with payment fees; AI = category "AI"; servers & tools = categories Infrastructure / Software;
 * marketing = category or department Marketing; salaries = category or department Team.
 */
const GROUP_SQL = sql.raw(`case
  when lower(s.name) = 'banking fees' then 'fees'
  when lower(c.name) = 'ai' then 'ai'
  when lower(c.name) = 'team' or lower(d.name) = 'team' then 'team'
  when lower(c.name) = 'marketing' or lower(d.name) = 'marketing' then 'marketing'
  when lower(c.name) in ('infrastructure', 'software') or lower(d.name) in ('infrastructure', 'software') then 'infra'
  else 'other' end`);

type Group = 'fees' | 'ai' | 'team' | 'marketing' | 'infra' | 'other';
const money = (d: Decimal) => d.toFixed(2);

export async function buildSummary(db: DbOrTx, org: string) {
  const rev = await db.execute<{ m: string; revenue: string; fees: string }>(sql`
    select to_char(p.occurred_on, 'YYYY-MM') as m, sum(${signedRevenueUsd})::text as revenue, sum(${feeUsd})::text as fees
      from payments p where p.organization_id = ${org} and ${revenueRowCond} group by 1`);
  const exp = await db.execute<{ m: string; g: Group; v: string }>(sql`
    select to_char(e.occurred_on, 'YYYY-MM') as m, ${GROUP_SQL} as g, sum(${signedExpenseUsd})::text as v
      from expenses e left join categories c on c.id = e.category_id left join categories s on s.id = e.subcategory_id left join departments d on d.id = e.department_id
     where e.organization_id = ${org} and ${expenseRowCond} group by 1, 2`);
  const keys = [...new Set([...rev.map((r) => r.m), ...exp.map((r) => r.m)])].sort();
  if (!keys.length) return { from: null, months: [], totals: null };
  // Every month from the first record to the current one.
  const now = new Date().toISOString().slice(0, 7);
  const months = monthList(keys[0]!, keys.at(-1)! > now ? keys.at(-1)! : now).map((m) => m.slice(0, 7));
  let cumulative = new Decimal(0);
  const rows = months.map((m) => {
    const r = rev.find((x) => x.m === m);
    const g = (k: Group) => exp.filter((x) => x.m === m && x.g === k).reduce((s, x) => s.plus(x.v), new Decimal(0));
    const revenue = new Decimal(r?.revenue ?? 0), fees = new Decimal(r?.fees ?? 0).plus(g('fees'));
    const ai = g('ai'), infra = g('infra'), marketing = g('marketing'), other = g('other'), team = g('team');
    const gross = revenue.minus(ai).minus(fees);
    const beforeSalaries = gross.minus(infra).minus(marketing).minus(other);
    const net = beforeSalaries.minus(team);
    cumulative = cumulative.plus(net);
    return {
      month: m, revenue: money(revenue), ai: money(ai), fees: money(fees), gross: money(gross),
      infra: money(infra), marketing: money(marketing), other: money(other), beforeSalaries: money(beforeSalaries),
      team: money(team), net: money(net), cumulative: money(cumulative),
    };
  });
  const sum = (k: keyof (typeof rows)[number]) => money(rows.reduce((s, r) => s.plus(r[k]), new Decimal(0)));
  const totals = {
    revenue: sum('revenue'), ai: sum('ai'), fees: sum('fees'), gross: sum('gross'), infra: sum('infra'), marketing: sum('marketing'),
    other: sum('other'), beforeSalaries: sum('beforeSalaries'), team: sum('team'), net: sum('net'),
    profitableMonths: rows.filter((r) => Number(r.net) > 0).length,
  };
  return { from: months[0], months: rows, totals };
}
