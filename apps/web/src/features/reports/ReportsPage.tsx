import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CheckCircle2, Download, Printer } from 'lucide-react';
import { Alert, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, PageLoader, Spinner, TabPanel, Tabs } from '@/components/ui';
import { Segmented } from '@/components/Segmented';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { formError } from '@/lib/form';
import { intlLocale, t, tName } from '@/lib/i18n';
import { AlertList } from './AlertList';
import { useAlerts, useCashFlow, useCompare, usePnl, type ComparisonRow, type Statement, type StatementRow } from './api';

// ---- month helpers (YYYY-MM keys, local time) -------------------------------------------------
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const shift = (m: string, n: number) => { const [y, mo] = m.split('-').map(Number); return key(new Date(y!, mo! - 1 + n, 1)); };
const NOW = key(new Date());
const monthLabel = (m: string, style: 'short' | 'long' = 'short') =>
  new Date(`${m.slice(0, 7)}-01T00:00:00`).toLocaleDateString(intlLocale, style === 'short' ? { month: 'short', year: '2-digit' } : { month: 'long', year: 'numeric' });
const rangeLabel = (from: string, to: string) => (from.slice(0, 7) === to.slice(0, 7) ? monthLabel(from, 'long') : `${monthLabel(from, 'long')} – ${monthLabel(to, 'long')}`);

type Range = { from: string; to: string };
const PRESETS: Record<string, () => Range> = {
  last12: () => ({ from: shift(NOW, -11), to: NOW }),
  thisYear: () => ({ from: `${NOW.slice(0, 4)}-01`, to: NOW }),
  lastYear: () => { const y = Number(NOW.slice(0, 4)) - 1; return { from: `${y}-01`, to: `${y}-12` }; },
};

function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const preset = Object.entries(PRESETS).find(([, f]) => { const r = f(); return r.from === value.from && r.to === value.to; })?.[0] ?? 'custom';
  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <Segmented label={t('Period')} value={preset} onChange={(p) => p !== 'custom' && onChange(PRESETS[p]!())}
        options={[{ value: 'last12', label: t('Last 12 months') }, { value: 'thisYear', label: t('This year') }, { value: 'lastYear', label: t('Last year') }, { value: 'custom', label: t('Custom') }]} />
      <div className="flex items-center gap-2 text-[13px] text-ink-subtle">
        <Input type="month" aria-label={t('From')} className="w-40" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
        —
        <Input type="month" aria-label={t('To')} className="w-40" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
      </div>
    </div>
  );
}

// ---- CSV (client side, labels in the UI language) ----------------------------------------------
function downloadCsv(filename: string, rows: Array<Array<string | null>>) {
  const cell = (v: string | null) => (v === null ? '' : /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const blob = new Blob(['﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

const rowLabel = (r: { kind: string; label: string }) => (r.kind === 'line' ? tName(r.label) : t(r.label));
const fmt = (r: { kind: string }, v: string | null) => (v === null ? '—' : r.kind === 'percent' ? `${Number(v).toLocaleString(intlLocale)}%` : formatMoney(v));
const ROW_STYLE: Record<string, string> = {
  section: 'bg-surface-muted/70 text-[11.5px] font-semibold uppercase tracking-wider text-ink-subtle',
  line: 'text-ink-muted',
  subtotal: 'font-medium text-ink',
  total: 'border-t-2 border-border font-semibold text-ink',
  percent: 'text-ink-subtle',
};

function StatementTable({ s, title, tip, filename, note }: { s: Statement; title: string; tip: string; filename: string; note?: string }) {
  const csv = () => downloadCsv(`${filename}-${s.from.slice(0, 7)}-${s.to.slice(0, 7)}.csv`, [
    ['', ...s.months.map((m) => monthLabel(m, 'long')), t('Total')],
    ...s.rows.map((r) => [rowLabel(r), ...r.values, r.total]),
  ]);
  return (
    <Card>
      <CardHeader title={title} tip={tip} description={rangeLabel(s.from, s.to)}
        actions={<div className="flex gap-2 print:hidden">
          <Button size="sm" variant="secondary" onClick={csv}><Download className="size-4" />CSV</Button>
          <Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="size-4" />{t('Print / PDF')}</Button>
        </div>} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-border text-[11.5px] font-medium uppercase tracking-wider text-ink-subtle">
              <th className="sticky left-0 z-10 min-w-52 bg-surface px-5 py-2.5 text-left font-medium" />
              {s.months.map((m) => <th key={m} className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{monthLabel(m)}</th>)}
              <th className="whitespace-nowrap px-5 py-2.5 text-right font-semibold text-ink">{t('Total')}</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r) => (
              <tr key={r.key} className={cn('border-b border-border/60', ROW_STYLE[r.kind])}>
                <td className={cn('sticky left-0 z-10 whitespace-nowrap bg-surface px-5 py-2', r.kind === 'line' && 'pl-8', r.kind === 'section' && 'bg-surface-muted')}>{rowLabel(r)}</td>
                {r.kind === 'section' ? <td colSpan={s.months.length + 1} /> : (
                  <>
                    {r.values.map((v, i) => <td key={i} className={cn('whitespace-nowrap px-3 py-2 text-right', r.kind === 'total' && v !== null && Number(v) < 0 && 'text-negative')}>{fmt(r, v)}</td>)}
                    <td className={cn('whitespace-nowrap px-5 py-2 text-right font-medium', r.kind === 'total' && Number(r.total) < 0 && 'text-negative')}>{fmt(r, r.total)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="px-5 py-3 text-xs text-ink-subtle">{note}</p>}
    </Card>
  );
}

function StatementTab({ kind }: { kind: 'pnl' | 'cashflow' }) {
  const [range, setRange] = useState<Range>(PRESETS.last12!());
  const pnl = usePnl(range), cf = useCashFlow(range);
  const q = kind === 'pnl' ? pnl : cf;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3"><RangePicker value={range} onChange={setRange} />{q.isFetching && <Spinner className="size-4" />}</div>
      {q.error && <Alert>{formError(q.error)}</Alert>}
      {q.data && (kind === 'pnl'
        ? <StatementTable s={q.data} filename="profit-and-loss" title={t('Profit & loss')}
            tip={t('Revenue by income category minus payment fees and expenses by category. Same rules as the Overview: only completed payments and paid expenses count; refunds reduce the category of the original payment.')}
            note={t('Planned and expected recurring payments, transfers, partner contributions and profit distributions are not part of profit.')} />
        : <StatementTable s={q.data} filename="cash-flow" title={t('Cash flow')}
            tip={t('Money that actually came in and went out, in USD at each transaction’s own exchange rate.')}
            note={t('Transfers between your own accounts are not included. Because each row uses its own rate, the total can differ from the change in USD-valued balances when exchange rates move.')} />)}
      {q.isPending && <PageLoader />}
    </div>
  );
}

// ---- Compare -------------------------------------------------------------------------------------
const COMPARE_PRESETS: Record<string, () => { aFrom: string; aTo: string; bFrom: string; bTo: string }> = {
  month: () => ({ aFrom: shift(NOW, -1), aTo: shift(NOW, -1), bFrom: shift(NOW, -2), bTo: shift(NOW, -2) }),
  quarter: () => ({ aFrom: shift(NOW, -3), aTo: shift(NOW, -1), bFrom: shift(NOW, -6), bTo: shift(NOW, -4) }),
  ytd: () => ({ aFrom: `${NOW.slice(0, 4)}-01`, aTo: NOW, bFrom: `${Number(NOW.slice(0, 4)) - 1}-01`, bTo: shift(NOW, -12) }),
};

function CompareTab() {
  const [preset, setPreset] = useState('month');
  const [r, setR] = useState(COMPARE_PRESETS.month!());
  const q = useCompare(r);
  const costLike = (row: ComparisonRow) => row.key === 'fees' || row.key.startsWith('expense:') || row.key === 'costs:total';
  const changeTone = (row: ComparisonRow) => {
    if (row.change === null || Number(row.change) === 0 || row.kind === 'section') return '';
    const up = Number(row.change) > 0;
    return (costLike(row) ? !up : up) ? 'text-positive' : 'text-negative';
  };
  const csv = () => q.data && downloadCsv(`comparison-${r.aFrom}-${r.aTo}-vs-${r.bFrom}-${r.bTo}.csv`, [
    ['', rangeLabel(r.aFrom, r.aTo), rangeLabel(r.bFrom, r.bTo), t('Change'), t('Change %')],
    ...q.data.rows.map((x) => [rowLabel(x), x.a, x.b, x.change, x.changePct]),
  ]);
  const set = (k: keyof typeof r, v: string) => { if (v) { setPreset('custom'); setR({ ...r, [k]: v }); } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <Segmented label={t('Compare')} value={preset} onChange={(p) => { setPreset(p); if (p !== 'custom') setR(COMPARE_PRESETS[p]!()); }}
          options={[{ value: 'month', label: t('Last month vs month before') }, { value: 'quarter', label: t('Last 3 months vs 3 before') }, { value: 'ytd', label: t('This year vs last year') }, { value: 'custom', label: t('Custom') }]} />
        {q.isFetching && <Spinner className="size-4" />}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 print:hidden">
        <div className="flex items-end gap-2">
          <Field label={t('Period A')}>{(p) => <Input {...p} type="month" value={r.aFrom} onChange={(e) => set('aFrom', e.target.value)} />}</Field>
          <Field label={t('to')}>{(p) => <Input {...p} type="month" value={r.aTo} onChange={(e) => set('aTo', e.target.value)} />}</Field>
        </div>
        <div className="flex items-end gap-2">
          <Field label={t('Period B (compared with)')}>{(p) => <Input {...p} type="month" value={r.bFrom} onChange={(e) => set('bFrom', e.target.value)} />}</Field>
          <Field label={t('to')}>{(p) => <Input {...p} type="month" value={r.bTo} onChange={(e) => set('bTo', e.target.value)} />}</Field>
        </div>
      </div>
      {q.error && <Alert>{formError(q.error)}</Alert>}
      {q.data && (
        <Card>
          <CardHeader title={t('Period comparison')} tip={t('Profit & loss totals of two periods side by side. Green means better for the business: more revenue or profit, lower costs.')}
            actions={<Button size="sm" variant="secondary" className="print:hidden" onClick={csv}><Download className="size-4" />CSV</Button>} />
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-border text-[11.5px] font-medium uppercase tracking-wider text-ink-subtle">
                  <th className="min-w-52 px-5 py-2.5 text-left font-medium" />
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">A · {rangeLabel(r.aFrom, r.aTo)}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">B · {rangeLabel(r.bFrom, r.bTo)}</th>
                  <th className="px-3 py-2.5 text-right font-medium">{t('Change')}</th>
                  <th className="px-5 py-2.5 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((x) => (
                  <tr key={x.key} className={cn('border-b border-border/60', ROW_STYLE[x.kind])}>
                    <td className={cn('whitespace-nowrap px-5 py-2', x.kind === 'line' && 'pl-8')} colSpan={x.kind === 'section' ? 5 : 1}>{rowLabel(x)}</td>
                    {x.kind !== 'section' && (
                      <>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{fmt(x, x.a)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{fmt(x, x.b)}</td>
                        <td className={cn('whitespace-nowrap px-3 py-2 text-right', changeTone(x))}>
                          {x.change === null ? '—' : x.kind === 'percent' ? `${Number(x.change) > 0 ? '+' : ''}${x.change} ${t('pts')}` : `${Number(x.change) > 0 ? '+' : ''}${formatMoney(x.change)}`}
                        </td>
                        <td className={cn('whitespace-nowrap px-5 py-2 text-right', changeTone(x))}>{x.changePct === null ? '—' : `${Number(x.changePct) > 0 ? '+' : ''}${x.changePct}%`}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {q.data.a.months !== q.data.b.months && <p className="px-5 py-3 text-xs text-warning">{t('The periods have a different number of months, so totals are not directly comparable.')}</p>}
        </Card>
      )}
    </div>
  );
}

// ---- Alerts & exports ----------------------------------------------------------------------------
function AlertsTab() {
  const q = useAlerts();
  if (q.isPending) return <PageLoader />;
  const alerts = q.data?.alerts ?? [];
  return (
    <Card>
      <CardHeader title={t('Financial alerts')} tip={t('Checked from your records every time you open this page. An alert disappears once its cause is fixed.')} />
      {alerts.length ? <AlertList alerts={alerts} /> : (
        <EmptyState icon={<CheckCircle2 className="size-6" />} title={t('Nothing needs attention')} description={t('No overdue payments, budget overruns, cash risks or unusual changes were found.')} />
      )}
      <details className="border-t border-border px-5 py-3 text-[13px] text-ink-subtle">
        <summary className="cursor-pointer font-medium text-ink-muted">{t('What is checked')}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {[
            'Negative account balances and currencies without an exchange rate.',
            'Base forecast: cash below zero within 6 months (critical within 3).',
            'Overdue recurring and planned payments; customer payments pending for over 7 days.',
            'Departments over budget this month, or that will be once upcoming payments are made.',
            'Last complete month: a loss, revenue more than 20% below the 3 months before, a category spending at least 1.5× its usual amount (and $200 more), customer churn at least 1.5× the usual rate.',
            'Approved profit distributions not yet paid, and partner shares that do not add up to 100%.',
          ].map((x) => <li key={x}>{t(x)}</li>)}
        </ul>
      </details>
    </Card>
  );
}

const DATASETS: Array<{ id: string; title: string; description: string; dated: boolean }> = [
  { id: 'income', title: 'Income', description: 'Payments and refunds with customer, product, category, original amount, rate, USD value and fees.', dated: true },
  { id: 'expenses', title: 'Expenses', description: 'Every expense with category, department, vendor, account, original amount, rate and USD value.', dated: true },
  { id: 'transfers', title: 'Transfers', description: 'Money moved between your own accounts.', dated: true },
  { id: 'customers', title: 'Customers', description: 'Customer list with status, acquisition source and lifetime revenue.', dated: false },
  { id: 'subscriptions', title: 'Subscriptions', description: 'All subscriptions with price, interval and dates.', dated: false },
];

function ExportsTab() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = useMemo(() => new URLSearchParams(Object.entries({ from, to }).filter(([, v]) => v)).toString(), [from, to]);
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('From')} hint={t('Optional — applies to dated data')}>{(p) => <Input {...p} type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label={t('To')}>{(p) => <Input {...p} type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />}</Field>
          {(from || to) && <Button variant="ghost" onClick={() => { setFrom(''); setTo(''); }}>{t('All time')}</Button>}
        </div>
        <p className="mt-3 text-[13px] text-ink-subtle">{t('CSV files open in Excel, Numbers and Google Sheets. Column names stay in English so files can be processed or imported again. Every export is recorded in the audit history.')}</p>
      </Card>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {DATASETS.map((d) => (
          <Card key={d.id} className="flex flex-col p-5">
            <h3 className="text-[15px] font-semibold">{t(d.title)}</h3>
            <p className="mt-1 flex-1 text-[13px] text-ink-subtle">{t(d.description)}</p>
            <div className="mt-4 flex items-center justify-between gap-2">
              <span className="text-xs text-ink-faint">{d.dated ? (from || to ? `${from || '…'} — ${to || '…'}` : t('All time')) : t('Current list')}</span>
              <a className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-surface-muted"
                href={`/api/exports/${d.id}${d.dated && query ? `?${query}` : ''}`} download>
                <Download className="size-4" />CSV
              </a>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

const TABS = ['pnl', 'cashflow', 'compare', 'alerts', 'export'] as const;

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab')! : 'pnl';
  const alerts = useAlerts();
  const n = alerts.data?.alerts.length ?? 0;
  return (
    <>
      <PageHeader title={t('Reports')} description={t('Profit & loss, cash flow and period comparisons, financial alerts, and data exports. All figures in USD, built from your records.')} />
      <Tabs value={tab} onValueChange={(v) => setParams(v === 'pnl' ? {} : { tab: v }, { replace: true })}
        tabs={[
          { value: 'pnl', label: t('Profit & loss') },
          { value: 'cashflow', label: t('Cash flow') },
          { value: 'compare', label: t('Compare periods') },
          { value: 'alerts', label: <span className="inline-flex items-center gap-1.5">{t('Alerts')}{n > 0 && <span className="rounded-full bg-warning-soft px-1.5 text-[11px] font-semibold text-warning">{n}</span>}</span> },
          { value: 'export', label: t('Export data') },
        ]}>
        <TabPanel value="pnl">{tab === 'pnl' && <StatementTab kind="pnl" />}</TabPanel>
        <TabPanel value="cashflow">{tab === 'cashflow' && <StatementTab kind="cashflow" />}</TabPanel>
        <TabPanel value="compare">{tab === 'compare' && <CompareTab />}</TabPanel>
        <TabPanel value="alerts"><AlertsTab /></TabPanel>
        <TabPanel value="export"><ExportsTab /></TabPanel>
      </Tabs>
    </>
  );
}
