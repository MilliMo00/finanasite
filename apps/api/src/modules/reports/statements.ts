/**
 * Financial statements built from the ledger definitions (finance/ledger.ts), in USD.
 *
 *  P&L (by month)   Revenue by income category (refunds follow their payment's category)
 *                   − payment fees − operating expenses by top-level category = net profit.
 *  Cash flow        Money that actually moved, at each transaction's own rate:
 *                   customer payments in − fees − refunds out + partner contributions
 *                   − expenses paid (+ vendor refunds) − profit distributions paid.
 *                   Transfers between own accounts are excluded (no money leaves the business).
 */
import { sql } from 'drizzle-orm';
import { addMonths, Decimal } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';

export type RowKind = 'section' | 'line' | 'subtotal' | 'total' | 'percent';
export interface StatementRow {
  key: string;
  kind: RowKind;
  /** English label or a stored name (category) — the UI translates both. */
  label: string;
  /** One value per month (decimal string, or null for a percent that cannot be computed). */
  values: Array<string | null>;
  total: string | null;
}
export interface Statement { months: string[]; rows: StatementRow[] }

type Row = Record<string, string | null>;
const D = (v: string | null | undefined) => new Decimal(v ?? 0);

export function monthList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = `${from.slice(0, 7)}-01`; m <= `${to.slice(0, 7)}-01`; m = addMonths(m, 1)) out.push(m);
  return out;
}
const lastDay = (month: string) => addMonths(month, 1);

/** Group flat (key, name, month, value) rows into lines with one value per month. */
function lines(rows: Row[], months: string[], prefix: string): StatementRow[] {
  const byKey = new Map<string, { label: string; v: Map<string, Decimal> }>();
  for (const r of rows) {
    const k = r.key ?? '';
    if (!byKey.has(k)) byKey.set(k, { label: r.name ?? 'Uncategorized', v: new Map() });
    byKey.get(k)!.v.set(r.month!, D(r.value));
  }
  return [...byKey.entries()]
    .map(([k, x]) => {
      const values = months.map((m) => x.v.get(m) ?? new Decimal(0));
      return { key: `${prefix}:${k || 'none'}`, kind: 'line' as const, label: x.label, values: values.map((v) => v.toFixed(2)), total: values.reduce((s, v) => s.plus(v), new Decimal(0)).toFixed(2) };
    })
    .filter((l) => l.values.some((v) => v !== '0.00'))
    .sort((a, b) => Number(b.total) - Number(a.total));
}

const sumRows = (rows: StatementRow[], months: string[]) =>
  months.map((_, i) => rows.reduce((s, r) => s.plus(r.values[i] ?? 0), new Decimal(0)));
const row = (key: string, kind: RowKind, label: string, values: Decimal[]): StatementRow => ({
  key, kind, label, values: values.map((v) => v.toFixed(2)), total: values.reduce((s, v) => s.plus(v), new Decimal(0)).toFixed(2),
});

export async function buildPnl(db: Db, org: string, from: string, to: string): Promise<Statement> {
  const months = monthList(from, to);
  const start = months[0]!, end = lastDay(months.at(-1)!);
  const [revenue, fees, expenses] = await Promise.all([
    db.execute<Row>(sql`
      select coalesce(c.id::text, '') as key, c.name, date_trunc('month', p.occurred_on)::date::text as month, sum(${signedRevenueUsd})::text as value
        from payments p
        left join payments o on o.id = p.refund_of_payment_id
        left join categories c on c.id = coalesce(p.category_id, o.category_id)
       where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on >= ${start} and p.occurred_on < ${end}
       group by 1, 2, 3`),
    db.execute<Row>(sql`
      select date_trunc('month', p.occurred_on)::date::text as month, sum(${feeUsd})::text as value
        from payments p where p.organization_id = ${org} and ${revenueRowCond} and p.occurred_on >= ${start} and p.occurred_on < ${end}
       group by 1`),
    db.execute<Row>(sql`
      select coalesce(c.id::text, '') as key, c.name, date_trunc('month', e.occurred_on)::date::text as month, sum(${signedExpenseUsd})::text as value
        from expenses e left join categories c on c.id = e.category_id
       where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on >= ${start} and e.occurred_on < ${end}
       group by 1, 2, 3`),
  ]);
  const revLines = lines(revenue, months, 'revenue');
  const expLines = lines(expenses, months, 'expense');
  const feeMap = new Map(fees.map((f) => [f.month!, D(f.value)]));
  const rev = sumRows(revLines, months);
  const fee = months.map((m) => feeMap.get(m) ?? new Decimal(0));
  const exp = sumRows(expLines, months);
  const costs = months.map((_, i) => exp[i]!.plus(fee[i]!));
  const profit = months.map((_, i) => rev[i]!.minus(costs[i]!));
  const totRev = rev.reduce((s, v) => s.plus(v), new Decimal(0));
  const totProfit = profit.reduce((s, v) => s.plus(v), new Decimal(0));
  const pct = (p: Decimal, r: Decimal) => (r.gt(0) ? p.div(r).times(100).toFixed(1) : null);
  return {
    months,
    rows: [
      { key: 'revenue', kind: 'section', label: 'Revenue', values: months.map(() => null), total: null },
      ...revLines,
      row('revenue:total', 'subtotal', 'Total revenue', rev),
      { key: 'costs', kind: 'section', label: 'Costs', values: months.map(() => null), total: null },
      row('fees', 'line', 'Payment fees', fee),
      ...expLines,
      row('costs:total', 'subtotal', 'Total costs', costs),
      row('profit', 'total', 'Net profit', profit),
      { key: 'margin', kind: 'percent', label: 'Profit margin', values: months.map((_, i) => pct(profit[i]!, rev[i]!)), total: pct(totProfit, totRev) },
    ],
  };
}

export async function buildCashFlow(db: Db, org: string, from: string, to: string): Promise<Statement> {
  const months = monthList(from, to);
  const start = months[0]!, end = lastDay(months.at(-1)!);
  const flows = await db.execute<Row>(sql`
    select key, date_trunc('month', d)::date::text as month, sum(v)::text as value from (
      select 'customers' as key, p.occurred_on as d, p.amount_usd as v from payments p
       where p.organization_id = ${org} and ${revenueRowCond} and p.kind = 'payment'
      union all
      select 'fees', p.occurred_on, -p.fee_usd from payments p
       where p.organization_id = ${org} and ${revenueRowCond} and p.kind = 'payment' and p.fee_usd <> 0
      union all
      select 'refunds', p.occurred_on, -p.amount_usd from payments p
       where p.organization_id = ${org} and ${revenueRowCond} and p.kind = 'refund'
      union all
      select 'contributions', c.occurred_on, c.amount_usd from partner_contributions c
       where c.organization_id = ${org} and c.deleted_at is null
      union all
      select 'expenses', e.occurred_on, -${signedExpenseUsd} from expenses e
       where e.organization_id = ${org} and ${expenseRowCond}
      union all
      select 'distributions', da.paid_on, -da.amount_usd from distribution_allocations da
        join distributions dd on dd.id = da.distribution_id
       where da.organization_id = ${org} and dd.status = 'paid' and dd.deleted_at is null and da.paid_on is not null
    ) x where d >= ${start} and d < ${end}
    group by 1, 2`);
  const get = (key: string) => months.map((m) => D(flows.find((f) => f.key === key && f.month === m)?.value));
  const inflow = { customers: get('customers'), contributions: get('contributions') };
  const outflow = { fees: get('fees'), refunds: get('refunds'), expenses: get('expenses'), distributions: get('distributions') };
  const totalIn = months.map((_, i) => inflow.customers[i]!.plus(inflow.contributions[i]!));
  const totalOut = months.map((_, i) => outflow.fees[i]!.plus(outflow.refunds[i]!).plus(outflow.expenses[i]!).plus(outflow.distributions[i]!));
  return {
    months,
    rows: [
      { key: 'in', kind: 'section', label: 'Money in', values: months.map(() => null), total: null },
      row('customers', 'line', 'Customer payments', inflow.customers),
      row('contributions', 'line', 'Partner contributions', inflow.contributions),
      row('in:total', 'subtotal', 'Total money in', totalIn),
      { key: 'out', kind: 'section', label: 'Money out', values: months.map(() => null), total: null },
      row('expenses', 'line', 'Expenses paid', outflow.expenses),
      row('fees', 'line', 'Payment fees', outflow.fees),
      row('refunds', 'line', 'Refunds to customers', outflow.refunds),
      row('distributions', 'line', 'Profit paid to partners', outflow.distributions),
      row('out:total', 'subtotal', 'Total money out', totalOut),
      row('net', 'total', 'Net cash flow', months.map((_, i) => totalIn[i]!.plus(totalOut[i]!))),
    ],
  };
}

export interface ComparisonRow { key: string; kind: RowKind; label: string; a: string | null; b: string | null; change: string | null; changePct: string | null }

/** Two periods side by side: P&L totals per line (B = the period to compare with, usually earlier). */
export async function comparePnl(db: Db, org: string, a: { from: string; to: string }, b: { from: string; to: string }) {
  const [pa, pb] = await Promise.all([buildPnl(db, org, a.from, a.to), buildPnl(db, org, b.from, b.to)]);
  const keys: Array<{ key: string; kind: RowKind; label: string }> = [];
  const seen = new Set<string>();
  const add = (r: StatementRow) => { if (!seen.has(r.key)) { seen.add(r.key); keys.push(r); } };
  // Keep the A order; lines that only exist in B go right after A's lines of the same section.
  for (const r of pa.rows) {
    if (r.kind === 'subtotal') for (const x of pb.rows) if (x.kind === 'line' && x.key.split(':')[0] === r.key.split(':')[0]) add(x);
    if (r.key === 'costs:total') for (const x of pb.rows) if (x.kind === 'line' && (x.key.startsWith('expense:') || x.key === 'fees')) add(x);
    add(r);
  }
  const find = (s: Statement, k: string) => s.rows.find((r) => r.key === k);
  const rows: ComparisonRow[] = keys.map((k) => {
    const ra = find(pa, k.key), rb = find(pb, k.key);
    if (k.kind === 'section') return { ...k, a: null, b: null, change: null, changePct: null };
    if (k.kind === 'percent') {
      const va = ra?.total ?? null, vb = rb?.total ?? null;
      return { ...k, a: va, b: vb, change: va !== null && vb !== null ? D(va).minus(vb).toFixed(1) : null, changePct: null };
    }
    const va = D(ra?.total ?? '0'), vb = D(rb?.total ?? '0');
    return {
      ...k, a: va.toFixed(2), b: vb.toFixed(2), change: va.minus(vb).toFixed(2),
      changePct: vb.isZero() ? null : va.minus(vb).div(vb.abs()).times(100).toFixed(1),
    };
  });
  return { a: { ...a, months: pa.months.length }, b: { ...b, months: pb.months.length }, rows };
}
