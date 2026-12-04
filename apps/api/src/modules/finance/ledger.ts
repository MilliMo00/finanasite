/**
 * Single source of truth for accounting definitions. Every report/dashboard uses these.
 *
 *  Revenue      = completed customer payments (incl. later refunded ones, at their original date)
 *                 − completed refunds (at the refund date). Pending/failed/cancelled never count.
 *  Payment fees = provider/processing fees on recognised payments (cost of revenue).
 *  Op. expenses = paid expenses − paid vendor refunds. Pending/void never count.
 *  Total costs  = operating expenses + payment fees
 *  Net profit   = revenue − total costs
 *  Excluded     : transfers, planned & recurring expectations, partner contributions, distributions.
 *
 *  Account balance (in the account's currency) = opening balance
 *    + net payments in − refunds out − expenses out + vendor refunds in
 *    + transfers in − transfers out + partner contributions in − paid profit distributions
 *  counting only movements on/after the opening-balance date.
 */
import { sql, type SQL } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { DbOrTx } from '../../db/client';
import { latestRates } from '../../lib/fx';

export const RECOGNISED_PAYMENT_STATUSES = ['completed', 'refunded', 'partially_refunded'] as const;

/** WHERE fragment for payments rows that affect revenue (alias `p`). */
export const revenueRowCond: SQL = sql.raw(
  `p.deleted_at is null and ((p.kind = 'payment' and p.status in ('completed','refunded','partially_refunded')) or (p.kind = 'refund' and p.status = 'completed'))`,
);
/** Signed USD revenue of a payments row (alias `p`). */
export const signedRevenueUsd: SQL = sql.raw(`(case when p.kind = 'refund' then -p.amount_usd else p.amount_usd end)`);
/** Fees on a payments row (alias `p`) — only on payments, not refunds. */
export const feeUsd: SQL = sql.raw(`(case when p.kind = 'payment' then p.fee_usd else 0 end)`);

/** WHERE fragment for expense rows that count (alias `e`). */
export const expenseRowCond: SQL = sql.raw(`e.deleted_at is null and e.status = 'paid'`);
export const signedExpenseUsd: SQL = sql.raw(`(case when e.kind = 'refund' then -e.amount_usd else e.amount_usd end)`);

/**
 * Cost areas used by the Marketing, Content and Infrastructure modules (and CAC).
 * An expense (alias `e`) belongs to an area when its department or top category has the area's
 * name, or it is linked to the area's object (campaign / content project).
 */
export const COST_AREAS = {
  marketing: { names: ['marketing'], link: 'campaign_id' },
  content: { names: ['content'], link: 'content_project_id' },
  infrastructure: { names: ['infrastructure', 'ai'], link: null },
} as const;
export type CostArea = keyof typeof COST_AREAS;

export function areaCond(area: CostArea, alias = 'e', withLink = true): SQL {
  const a = COST_AREAS[area];
  const names = a.names.map((n) => `'${n}'`).join(',');
  return sql.raw(`(${a.link && withLink ? `${alias}.${a.link} is not null or ` : ''}${alias}.department_id in (select id from departments where lower(name) in (${names}))
    or ${alias}.category_id in (select id from categories where lower(name) in (${names})))`);
}

/** Revenue, costs and net profit for a period (same definitions as the Overview KPIs). Bounds optional. */
export async function profitFor(db: DbOrTx, orgId: string, from?: string | null, to?: string | null) {
  const range = (col: SQL) => sql`${from ? sql`and ${col} >= ${from}` : sql``} ${to ? sql`and ${col} <= ${to}` : sql``}`;
  const [row] = await db.execute<{ revenue: string; fees: string; expenses: string }>(sql`
    select (select coalesce(sum(${signedRevenueUsd}), 0) from payments p where p.organization_id = ${orgId} and ${revenueRowCond} ${range(sql.raw('p.occurred_on'))})::text as revenue,
           (select coalesce(sum(${feeUsd}), 0) from payments p where p.organization_id = ${orgId} and ${revenueRowCond} ${range(sql.raw('p.occurred_on'))})::text as fees,
           (select coalesce(sum(${signedExpenseUsd}), 0) from expenses e where e.organization_id = ${orgId} and ${expenseRowCond} ${range(sql.raw('e.occurred_on'))})::text as expenses`);
  const revenue = new Decimal(row!.revenue), costs = new Decimal(row!.expenses).plus(row!.fees);
  return { revenue: revenue.toFixed(2), fees: new Decimal(row!.fees).toFixed(2), expenses: new Decimal(row!.expenses).toFixed(2), costs: costs.toFixed(2), profit: revenue.minus(costs).toFixed(2) };
}

export interface AccountBalance {
  id: string;
  name: string;
  type: string;
  currency: string;
  isActive: boolean;
  openingBalance: string;
  openingBalanceDate: string | null;
  network: string | null;
  walletAddress: string | null;
  institution: string | null;
  notes: string | null;
  /** Balance in the account's own currency. */
  balance: string;
  /** Latest USD rate used for valuation; null when unknown. */
  rate: string | null;
  /** Balance valued in USD at the latest rate; null when no rate exists. */
  balanceUsd: string | null;
}

/** Every money movement per account (in the account's currency), as rows of (account_id, occurred_on, amt). */
export function accountFlowsSql(orgId: string): SQL {
  return sql`
      select p.account_id, p.occurred_on,
             case when p.kind = 'refund' then -p.amount else p.amount - (p.fee_usd / p.fx_rate) end as amt
        from payments p
       where p.organization_id = ${orgId} and p.account_id is not null and ${revenueRowCond}
      union all
      select e.account_id, e.occurred_on, case when e.kind = 'refund' then e.amount else -e.amount end
        from expenses e
       where e.organization_id = ${orgId} and e.account_id is not null and ${expenseRowCond}
      union all
      select t.to_account_id, t.occurred_on, t.amount_received
        from transfers t where t.organization_id = ${orgId} and t.deleted_at is null
      union all
      select t.from_account_id, t.occurred_on, -t.amount_sent
        from transfers t where t.organization_id = ${orgId} and t.deleted_at is null
      union all
      select c.account_id, c.occurred_on, c.amount
        from partner_contributions c
       where c.organization_id = ${orgId} and c.account_id is not null and c.deleted_at is null
      union all
      select da.account_id, da.paid_on, -da.amount_usd
        from distribution_allocations da join distributions d on d.id = da.distribution_id
       where da.organization_id = ${orgId} and da.account_id is not null and da.paid_on is not null
         and d.status = 'paid' and d.deleted_at is null`;
}

export async function accountBalances(db: DbOrTx, orgId: string): Promise<AccountBalance[]> {
  const rows = await db.execute<Record<string, string | null | boolean>>(sql`
    with flows as (
      ${accountFlowsSql(orgId)}
    )
    select a.id, a.name, a.type, a.currency, a.is_active, a.opening_balance::text as opening_balance,
           a.opening_balance_date::text as opening_balance_date, a.network, a.wallet_address, a.institution, a.notes,
           (a.opening_balance + coalesce(sum(f.amt) filter (
              where a.opening_balance_date is null or f.occurred_on >= a.opening_balance_date), 0))::text as balance
      from financial_accounts a
      left join flows f on f.account_id = a.id
     where a.organization_id = ${orgId} and a.deleted_at is null
     group by a.id
     order by a.is_active desc, a.name`);
  const rates = await latestRates(db, orgId);
  return rows.map((r) => {
    const rate = rates.get(r.currency as string) ?? null;
    const balance = new Decimal(r.balance as string);
    return {
      id: r.id as string,
      name: r.name as string,
      type: r.type as string,
      currency: r.currency as string,
      isActive: r.is_active as boolean,
      openingBalance: r.opening_balance as string,
      openingBalanceDate: r.opening_balance_date as string | null,
      network: r.network as string | null,
      walletAddress: r.wallet_address as string | null,
      institution: r.institution as string | null,
      notes: r.notes as string | null,
      balance: balance.toFixed(),
      rate,
      balanceUsd: rate ? balance.times(rate).toFixed(2) : null,
    };
  });
}
