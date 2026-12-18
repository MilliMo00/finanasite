import { sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { latestRates } from '../../lib/fx';
import { ensureOccurrences } from '../planning/recurring';
import { buildMetraAnalytics } from '../metra/analytics';
import { accountBalances, profitFor } from '../finance/ledger';

/**
 * Free money = what is on the accounts now − what still has to be paid by the end of this month.
 *
 * Still to pay (each item counted once):
 *  - salaries: each active person's agreed monthly pay minus what was already paid to them this month
 *    (Team expenses linked to the person, bonuses excluded);
 *  - profit-share bonus for this month, estimated, minus bonuses already paid this month;
 *  - recurring payments still expected by the month end (overdue ones included);
 *  - planned expenses not yet paid, due by the month end;
 *  - approved profit distributions not yet paid out.
 * Prepaid AI balances (an account at an AI provider, e.g. OpenRouter) can only be spent on AI:
 * they are shown apart and are not counted as free.
 */
const D = (v: Decimal.Value | null | undefined) => new Decimal(v ?? 0);
const money = (d: Decimal) => d.toFixed(2);
const PREPAID_AI = /openrouter/i;
const PER_MONTH: Record<string, Decimal> = { monthly: D(1), weekly: D(52).div(12) };

const lastDayOf = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
};

export interface FreeMoneyItem { kind: 'salary' | 'bonus' | 'recurring' | 'planned' | 'distribution'; name: string; dueOn: string | null; amountUsd: string }

export async function buildFreeMoney(db: Db, org: string, today: string) {
  const monthStart = `${today.slice(0, 7)}-01`, monthEnd = lastDayOf(today);
  await ensureOccurrences(db, org, today);
  const rates = await latestRates(db, org);
  const usd = (amount: string, cur: string) => { const r = rates.get(cur); return r ? D(amount).times(r) : null; };
  const unvalued = new Set<string>();

  // ---- Cash -------------------------------------------------------------------------------
  const accounts = (await accountBalances(db, org)).filter((a) => a.isActive);
  const isPrepaidAi = (a: { name: string; institution: string | null }) => PREPAID_AI.test(a.institution ?? '') || PREPAID_AI.test(a.name);
  let cash = D(0), prepaidAi = D(0);
  for (const a of accounts) {
    if (a.balanceUsd === null) { unvalued.add(a.currency); continue; }
    if (isPrepaidAi(a)) prepaidAi = prepaidAi.plus(a.balanceUsd); else cash = cash.plus(a.balanceUsd);
  }

  const items: FreeMoneyItem[] = [];
  const add = (kind: FreeMoneyItem['kind'], name: string, dueOn: string | null, amount: Decimal | null, cur?: string) => {
    if (amount === null) { if (cur) unvalued.add(cur); return; }
    if (amount.gt(0)) items.push({ kind, name, dueOn, amountUsd: money(amount) });
  };

  // ---- Salaries still unpaid this month ---------------------------------------------------
  const team = await db.execute<{ id: string; name: string; amount: string; cur: string; iv: string; paid: string }>(sql`
    select e.id, e.full_name as name, e.compensation_amount::text as amount, e.compensation_currency as cur, e.pay_interval::text as iv,
           coalesce((select sum(case when x.kind = 'refund' then -x.amount_usd else x.amount_usd end) from expenses x
                       left join categories s on s.id = x.subcategory_id
                      where x.organization_id = ${org} and x.employee_id = e.id and x.deleted_at is null and x.status = 'paid'
                        and coalesce(lower(s.name), '') <> 'bonuses' and x.occurred_on between ${monthStart} and ${monthEnd}), 0)::text as paid
      from employees e
     where e.organization_id = ${org} and e.deleted_at is null and e.status = 'active'
       and e.compensation_amount is not null and e.pay_interval is not null
       and (e.start_on is null or e.start_on <= ${monthEnd}) and (e.end_on is null or e.end_on >= ${monthStart})
     order by e.full_name`);
  for (const e of team) {
    const per = PER_MONTH[e.iv];
    if (!per) continue; // quarterly / yearly pay is not due every month
    const agreed = usd(e.amount, e.cur);
    add('salary', e.name, monthEnd, agreed && agreed.times(per).minus(e.paid), e.cur);
  }

  // ---- Profit-share bonus (estimate on this month so far) ------------------------------------
  const analytics = await buildMetraAnalytics(db, org, monthStart, today);
  const split = analytics.split.find((s) => s.month === today.slice(0, 7));
  if (split) add('bonus', 'Profit share', monthEnd, D(split.bonusTotal).minus(split.bonusesPaid));

  // ---- Recurring payments still expected by the month end ---------------------------------
  const occ = await db.execute<{ name: string; due: string; amount: string; cur: string }>(sql`
    select r.name, o.due_on::text as due, o.amount::text as amount, o.currency as cur
      from recurring_expense_occurrences o join recurring_expenses r on r.id = o.recurring_expense_id
     where o.organization_id = ${org} and o.status = 'expected' and o.due_on <= ${monthEnd}
       and r.deleted_at is null and r.status = 'active'
     order by o.due_on`);
  for (const o of occ) add('recurring', o.name, o.due, usd(o.amount, o.cur), o.cur);

  // ---- Planned expenses due by the month end ---------------------------------------------
  const planned = await db.execute<{ name: string; due: string; amount: string; cur: string }>(sql`
    select p.description as name, p.due_on::text as due, p.amount::text as amount, p.currency as cur
      from planned_expenses p
     where p.organization_id = ${org} and p.deleted_at is null and p.status in ('planned', 'approved', 'due') and p.due_on <= ${monthEnd}
     order by p.due_on`);
  for (const p of planned) add('planned', p.name, p.due, usd(p.amount, p.cur), p.cur);

  // ---- Approved distributions not yet paid -----------------------------------------------
  const dists = await db.execute<{ name: string; amount: string }>(sql`
    select to_char(d.period_start, 'YYYY-MM') || ' … ' || to_char(d.period_end, 'YYYY-MM') as name, coalesce(sum(a.amount_usd), 0)::text as amount
      from distributions d join distribution_allocations a on a.distribution_id = d.id
     where d.organization_id = ${org} and d.deleted_at is null and d.status = 'approved'
     group by d.id order by d.period_end`);
  for (const d of dists) add('distribution', d.name, null, D(d.amount));

  const toPay = items.reduce((s, i) => s.plus(i.amountUsd), D(0));
  const byKind = Object.fromEntries((['salary', 'bonus', 'recurring', 'planned', 'distribution'] as const)
    .map((k) => [k, money(items.filter((i) => i.kind === k).reduce((s, i) => s.plus(i.amountUsd), D(0)))])) as Record<FreeMoneyItem['kind'], string>;
  const month = await profitFor(db, org, monthStart, today);

  return {
    asOf: today,
    monthEnd,
    /** Cash on active accounts, prepaid AI balances excluded. */
    cash: money(cash),
    prepaidAi: money(prepaidAi),
    toPay: money(toPay),
    byKind,
    items,
    /** cash − still to pay: what can be spent on tests and the like without missing a payment. */
    free: money(cash.minus(toPay)),
    /** This month on its own: net profit so far − still to pay. */
    monthProfit: month.profit,
    monthAfterPayments: money(D(month.profit).minus(toPay)),
    /** Currencies without an exchange rate: those amounts are left out. */
    unvalued: [...unvalued].sort(),
  };
}
