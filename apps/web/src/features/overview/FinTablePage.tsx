import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Alert, Button, Card, PageHeader, PageLoader } from '@/components/ui';
import { axisDate } from '@/components/charts/TrendCharts';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

type Spend = Record<'channels' | 'posts' | 'crmNumbers' | 'bots' | 'crmAi' | 'boosts', string>;
interface Month {
  month: string; partial: boolean;
  revenue: string; fees: string; netIn: string; salaries: string; openrouter: string; aiPosts: string; marketing: string; servers: string; other: string;
  costs: string; gross: string; net: string; cumulative: string; grossMarginPct: string | null; netMarginPct: string | null;
  spending: Spend; payers: number; newUsers: number; returned: number; left: number | null; arpu: string | null;
  crmUsersPerDay: number; contentUsersPerDay: number;
  crmAiPaid: string; crmAiCost: string; crmAiEarned: string; crmAiMarkup: string | null;
}
type MoneyKey = 'revenue' | 'fees' | 'netIn' | 'salaries' | 'openrouter' | 'aiPosts' | 'marketing' | 'servers' | 'other' | 'costs' | 'gross' | 'net' | 'crmAiPaid' | 'crmAiCost' | 'crmAiEarned';
interface FinTable {
  months: Month[];
  totals: (Record<MoneyKey, string> & { spending: Spend; users: number; grossMarginPct: string | null; netMarginPct: string | null; crmAiMarkup: string | null; arpu: string | null }) | null;
}

type Kind = 'money' | 'cost' | 'signed' | 'count' | 'pct' | 'ratio' | 'num';
interface Row { label: string; hint?: string; kind: Kind; style?: 'total' | 'sub'; get: (m: Month) => string | number | null; total?: (tt: NonNullable<FinTable['totals']>, ms: Month[]) => string | number | null; hideIfZero?: boolean }

const fmtMonth = axisDate('month');
const N = (v: string | number | null | undefined) => Number(v ?? 0);
const sumN = (ms: Month[], f: (m: Month) => number | null) => ms.reduce((s, m) => s + (f(m) ?? 0), 0);

const SECTIONS: Array<{ title: string; rows: Row[] }> = [
  {
    title: t('Money in'),
    rows: [
      { label: t('Customer top-ups'), hint: t('What came in through TriBit'), kind: 'money', get: (m) => m.revenue, total: (tt) => tt.revenue },
      { label: t('TriBit fees'), kind: 'cost', style: 'sub', get: (m) => m.fees, total: (tt) => tt.fees },
      { label: t('Net money in'), kind: 'money', style: 'total', get: (m) => m.netIn, total: (tt) => tt.netIn },
    ],
  },
  {
    title: t('Costs'),
    rows: [
      { label: t('Salaries'), kind: 'cost', get: (m) => m.salaries, total: (tt) => tt.salaries },
      { label: t('OpenRouter (AI in CRM)'), kind: 'cost', get: (m) => m.openrouter, total: (tt) => tt.openrouter },
      { label: t('AI for posts (xAI, Gemini, Perplexity)'), kind: 'cost', get: (m) => m.aiPosts, total: (tt) => tt.aiPosts },
      { label: t('Marketing'), kind: 'cost', get: (m) => m.marketing, total: (tt) => tt.marketing },
      { label: t('Servers'), kind: 'cost', get: (m) => m.servers, total: (tt) => tt.servers },
      { label: t('Other'), kind: 'cost', get: (m) => m.other, total: (tt) => tt.other, hideIfZero: true },
      { label: t('Total costs'), kind: 'cost', style: 'total', get: (m) => m.costs, total: (tt) => tt.costs },
    ],
  },
  {
    title: t('Profit'),
    rows: [
      { label: t('Gross profit'), hint: t('Net money in − AI: what the product earns'), kind: 'signed', get: (m) => m.gross, total: (tt) => tt.gross },
      { label: t('Gross margin'), kind: 'pct', style: 'sub', get: (m) => m.grossMarginPct, total: (tt) => tt.grossMarginPct },
      { label: t('Net profit'), hint: t('After salaries, marketing and servers'), kind: 'signed', style: 'total', get: (m) => m.net, total: (tt) => tt.net },
      { label: t('Net margin'), kind: 'pct', style: 'sub', get: (m) => m.netMarginPct, total: (tt) => tt.netMarginPct },
      { label: t('Running total'), hint: t('Profit since the start'), kind: 'signed', get: (m) => m.cumulative, total: (tt) => tt.net },
    ],
  },
  {
    title: t('Users'),
    rows: [
      { label: t('Paying users'), hint: t('Topped up in the month'), kind: 'count', get: (m) => m.payers, total: (tt) => tt.users },
      { label: t('New users'), kind: 'count', style: 'sub', get: (m) => m.newUsers, total: (_, ms) => sumN(ms, (m) => m.newUsers) },
      { label: t('Came back'), hint: t('Paid again after a month without paying'), kind: 'count', style: 'sub', get: (m) => m.returned, total: (_, ms) => sumN(ms, (m) => m.returned) },
      { label: t('Left'), hint: t('Paid last month, not this one'), kind: 'count', style: 'sub', get: (m) => m.left, total: (_, ms) => sumN(ms, (m) => m.left) },
      { label: t('Revenue per paying user'), kind: 'money', get: (m) => m.arpu, total: (tt) => tt.arpu },
      { label: t('CRM: users per day'), hint: t('Average'), kind: 'num', get: (m) => m.crmUsersPerDay },
      { label: t('Content: users per day'), hint: t('Average'), kind: 'num', get: (m) => m.contentUsersPerDay },
    ],
  },
  {
    title: t('What customers spend their balance on'),
    rows: [
      { label: t('AI in CRM funnels'), kind: 'money', get: (m) => m.spending.crmAi, total: (tt) => tt.spending.crmAi },
      { label: t('CRM: Telegram numbers ($45/mo)'), kind: 'money', get: (m) => m.spending.crmNumbers, total: (tt) => tt.spending.crmNumbers },
      { label: t('CRM: bots ($25/mo)'), kind: 'money', get: (m) => m.spending.bots, total: (tt) => tt.spending.bots },
      { label: t('Channels ($10/mo)'), kind: 'money', get: (m) => m.spending.channels, total: (tt) => tt.spending.channels },
      { label: t('Posts and images'), kind: 'money', get: (m) => m.spending.posts, total: (tt) => tt.spending.posts },
      { label: t('Boosts and reactions'), kind: 'money', get: (m) => m.spending.boosts, total: (tt) => tt.spending.boosts, hideIfZero: true },
    ],
  },
  {
    title: t('AI in CRM: markup'),
    rows: [
      { label: t('Customers paid for AI'), kind: 'money', get: (m) => m.crmAiPaid, total: (tt) => tt.crmAiPaid },
      { label: t('OpenRouter cost'), kind: 'cost', get: (m) => m.crmAiCost, total: (tt) => tt.crmAiCost },
      { label: t('Earned on AI'), kind: 'signed', style: 'total', get: (m) => m.crmAiEarned, total: (tt) => tt.crmAiEarned },
      { label: t('Markup'), kind: 'ratio', style: 'sub', get: (m) => m.crmAiMarkup, total: (tt) => tt.crmAiMarkup },
    ],
  },
];

function fmt(kind: Kind, v: string | number | null): string {
  if (v === null || v === undefined) return '—';
  const n = N(v);
  switch (kind) {
    case 'money': return n === 0 ? '—' : formatMoney(n);
    case 'cost': return n === 0 ? '—' : `−${formatMoney(n)}`;
    case 'signed': return n === 0 ? '—' : `${n > 0 ? '+' : ''}${formatMoney(n)}`;
    case 'pct': return `${n.toFixed(0)}%`;
    case 'ratio': return `×${n.toFixed(2)}`;
    case 'num': return n === 0 ? '—' : String(n);
    default: return n === 0 ? '—' : String(n);
  }
}
const tone = (kind: Kind, v: string | number | null) =>
  (kind === 'signed' || kind === 'pct') && v !== null ? (N(v) < 0 ? 'text-negative' : N(v) > 0 ? 'text-positive' : '') : kind === 'cost' ? 'text-ink-muted' : '';

function toCsv(d: FinTable) {
  const esc = (s: string) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [[t('Row'), ...d.months.map((m) => m.month), t('Total')].join(';')];
  for (const s of SECTIONS) {
    lines.push(esc(s.title));
    for (const r of s.rows) {
      const raw = (v: string | number | null) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
      lines.push([esc(r.label), ...d.months.map((m) => raw(r.get(m))), raw(r.total ? r.total(d.totals!, d.months) : null)].join(';'));
    }
  }
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `metra-fintable-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** METRA's financial table: months as columns, only the rows that matter for this business. */
export function FinTablePage() {
  const q = useQuery({ queryKey: ['overview', 'fintable'], queryFn: () => api.get<FinTable>('/overview/fintable') });
  const d = q.data;
  return (
    <>
      <PageHeader title={t('Financial table')}
        description={t('Month by month since the start: money in, the four costs (salaries, OpenRouter and AI, marketing, servers), profit, users and the AI markup. Everything is calculated from your records; nothing to fill in by hand except salaries, marketing and servers.')}
        actions={d?.totals ? <Button variant="secondary" size="sm" onClick={() => toCsv(d)}><Download className="size-4" />{t('Download for Excel')}</Button> : undefined} />
      {q.isPending ? <PageLoader /> : q.isError || !d ? <Alert>{t('Could not load the financial table.')}</Alert> : !d.totals ? (
        <Alert tone="info">{t('No records yet.')}</Alert>
      ) : (
        <Card className="min-w-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px] tabular-nums">
              <thead>
                <tr className="border-b border-border bg-surface-muted/60 text-[11.5px] uppercase tracking-wider text-ink-subtle">
                  <th className="sticky left-0 z-10 min-w-[230px] bg-surface-muted px-4 py-2.5 text-left font-medium">{t('Row')}</th>
                  {d.months.map((m) => (
                    <th key={m.month} className="whitespace-nowrap px-3 py-2.5 text-right font-medium">
                      {fmtMonth(`${m.month}-01`)}{m.partial && <span className="block text-[10.5px] font-normal normal-case tracking-normal text-ink-faint">{t('in progress')}</span>}
                    </th>
                  ))}
                  <th className="whitespace-nowrap border-l border-border px-4 py-2.5 text-right font-semibold text-ink">{t('Total')}</th>
                </tr>
              </thead>
              {SECTIONS.map((s) => (
                <tbody key={s.title}>
                  <tr>
                    <td colSpan={d.months.length + 2} className="sticky left-0 bg-surface px-4 pb-1.5 pt-5 text-[12px] font-semibold uppercase tracking-wider text-brand-700">{s.title}</td>
                  </tr>
                  {s.rows.filter((r) => !r.hideIfZero || (r.total && N(r.total(d.totals!, d.months)) !== 0)).map((r) => {
                    const total = r.total ? r.total(d.totals!, d.months) : null;
                    return (
                      <tr key={r.label} className={cn('border-b border-border/60 hover:bg-surface-muted/40', r.style === 'total' && 'font-semibold')}>
                        <td className={cn('sticky left-0 z-10 bg-surface px-4 py-1.5', r.style === 'sub' && 'pl-8 text-ink-muted')}>
                          {r.label}
                          {r.hint && <span className="block text-[11.5px] font-normal text-ink-faint">{r.hint}</span>}
                        </td>
                        {d.months.map((m) => {
                          const v = r.get(m);
                          return <td key={m.month} className={cn('whitespace-nowrap px-3 py-1.5 text-right', tone(r.kind, v), m.partial && 'bg-surface-muted/30')}>{fmt(r.kind, v)}</td>;
                        })}
                        <td className={cn('whitespace-nowrap border-l border-border px-4 py-1.5 text-right font-semibold', tone(r.kind, total))}>{r.total ? fmt(r.kind, total) : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
