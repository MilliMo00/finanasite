/**
 * Raw data exports as CSV (UTF-8 with BOM so Excel opens Cyrillic correctly). Every row keeps its
 * original amount, currency and rate next to the USD value. Deleted rows are never exported.
 * Column headers stay in English so the files can be re-imported or processed by scripts.
 */
import { sql, type SQL } from 'drizzle-orm';

export const EXPORT_DATASETS = ['income', 'expenses', 'transfers', 'customers', 'subscriptions'] as const;
export type ExportDataset = (typeof EXPORT_DATASETS)[number];

/** Columns: [header, sql expression, isText]. Text cells are guarded against spreadsheet formula injection. */
type Col = [string, string, boolean];

const DATASETS: Record<ExportDataset, { from: string; date: string | null; order: string; cols: Col[] }> = {
  income: {
    from: `payments p left join customers c on c.id = p.customer_id left join products pr on pr.id = p.product_id
           left join categories cat on cat.id = p.category_id left join financial_accounts a on a.id = p.account_id`,
    date: 'p.occurred_on', order: 'p.occurred_on, p.created_at',
    cols: [['date', 'p.occurred_on', false], ['kind', 'p.kind', true], ['status', 'p.status', true], ['description', 'p.description', true],
      ['customer', 'c.name', true], ['customer_email', 'c.email', true], ['product', 'pr.name', true], ['category', 'cat.name', true],
      ['amount', 'p.amount', false], ['currency', 'p.currency', true], ['fx_rate', 'p.fx_rate', false], ['amount_usd', 'p.amount_usd', false],
      ['fee_usd', 'p.fee_usd', false], ['payment_method', 'p.payment_method', true], ['account', 'a.name', true],
      ['reference', 'p.transaction_reference', true], ['refund_of', 'p.refund_of_payment_id', true], ['notes', 'p.notes', true], ['id', 'p.id', true]],
  },
  expenses: {
    from: `expenses e left join categories cat on cat.id = e.category_id left join categories sub on sub.id = e.subcategory_id
           left join departments d on d.id = e.department_id left join vendors v on v.id = e.vendor_id
           left join financial_accounts a on a.id = e.account_id left join employees em on em.id = e.employee_id
           left join campaigns cp on cp.id = e.campaign_id left join content_projects cpr on cpr.id = e.content_project_id
           left join products pr on pr.id = e.product_id`,
    date: 'e.occurred_on', order: 'e.occurred_on, e.created_at',
    cols: [['date', 'e.occurred_on', false], ['kind', 'e.kind', true], ['status', 'e.status', true], ['description', 'e.description', true],
      ['category', 'cat.name', true], ['subcategory', 'sub.name', true], ['department', 'd.name', true], ['vendor', 'v.name', true],
      ['amount', 'e.amount', false], ['currency', 'e.currency', true], ['fx_rate', 'e.fx_rate', false], ['amount_usd', 'e.amount_usd', false],
      ['payment_method', 'e.payment_method', true], ['account', 'a.name', true], ['team_member', 'em.full_name', true],
      ['campaign', 'cp.name', true], ['content_project', 'cpr.name', true], ['product', 'pr.name', true],
      ['responsible_person', 'e.responsible_person', true], ['notes', 'e.notes', true], ['id', 'e.id', true]],
  },
  transfers: {
    from: `transfers t join financial_accounts fa on fa.id = t.from_account_id join financial_accounts ta on ta.id = t.to_account_id`,
    date: 't.occurred_on', order: 't.occurred_on, t.created_at',
    cols: [['date', 't.occurred_on', false], ['from_account', 'fa.name', true], ['amount_sent', 't.amount_sent', false], ['currency_sent', 't.currency_sent', true],
      ['to_account', 'ta.name', true], ['amount_received', 't.amount_received', false], ['currency_received', 't.currency_received', true],
      ['fx_rate', 't.fx_rate', false], ['amount_usd', 't.amount_usd', false], ['notes', 't.notes', true], ['id', 't.id', true]],
  },
  customers: {
    from: `customers c left join campaigns cp on cp.id = c.campaign_id`,
    date: null, order: 'c.name',
    cols: [['name', 'c.name', true], ['email', 'c.email', true], ['company', 'c.company', true], ['status', 'c.status', true],
      ['registered_on', 'c.registered_on', false], ['converted_on', 'c.converted_on', false], ['churned_on', 'c.churned_on', false],
      ['acquisition_source', 'c.acquisition_source', true], ['campaign', 'cp.name', true],
      ['lifetime_revenue_usd', `(select coalesce(sum(case when p.kind = 'refund' then -p.amount_usd else p.amount_usd end), 0) from payments p
        where p.customer_id = c.id and p.deleted_at is null and ((p.kind = 'payment' and p.status in ('completed','refunded','partially_refunded')) or (p.kind = 'refund' and p.status = 'completed')))`, false],
      ['notes', 'c.notes', true], ['id', 'c.id', true]],
  },
  subscriptions: {
    from: `subscriptions s join customers c on c.id = s.customer_id left join products pr on pr.id = s.product_id`,
    date: null, order: 'c.name, s.started_on',
    cols: [['customer', 'c.name', true], ['product', 'pr.name', true], ['status', 's.status', true], ['amount', 's.amount', false],
      ['currency', 's.currency', true], ['billing_interval', 's.billing_interval', true], ['custom_interval_days', 's.custom_interval_days', false],
      ['started_on', 's.started_on', false], ['trial_ends_on', 's.trial_ends_on', false], ['cancelled_on', 's.cancelled_on', false],
      ['ended_on', 's.ended_on', false], ['notes', 's.notes', true], ['id', 's.id', true]],
  },
};

/** RFC 4180 cell; text starting with = + - @ (or tab/CR) gets a leading ' so spreadsheets don't run it as a formula. */
export function csvCell(v: unknown, isText: boolean): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (isText && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][], textCols?: boolean[]): string {
  const lines = [headers.map((h) => csvCell(h, true)).join(',')];
  for (const r of rows) lines.push(r.map((v, i) => csvCell(v, textCols ? textCols[i]! : typeof v === 'string')).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export async function exportDataset(
  db: { execute: (q: SQL) => Promise<Array<Record<string, unknown>>> },
  org: string, dataset: ExportDataset, from?: string, to?: string,
) {
  const d = DATASETS[dataset];
  const alias = d.from.trim().split(/\s+/)[1]!;
  const conds: SQL[] = [sql.raw(`${alias}.organization_id = `), sql`${org}`, sql.raw(` and ${alias}.deleted_at is null`)];
  if (d.date && from) conds.push(sql.raw(` and ${d.date} >= `), sql`${from}`);
  if (d.date && to) conds.push(sql.raw(` and ${d.date} <= `), sql`${to}`);
  const select = d.cols.map(([h, expr], i) => `(${expr})::text as c${i}`).join(', ');
  const rows = await db.execute(sql.join([sql.raw(`select ${select} from ${d.from} where `), ...conds, sql.raw(` order by ${d.order}`)], sql``));
  return {
    csv: toCsv(d.cols.map((c) => c[0]), rows.map((r) => d.cols.map((_, i) => r[`c${i}`])), d.cols.map((c) => c[2])),
    count: rows.length,
  };
}
