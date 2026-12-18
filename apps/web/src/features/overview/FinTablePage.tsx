import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download } from 'lucide-react';
import { Alert, Button, Card, PageHeader, PageLoader } from '@/components/ui';
import { axisDate } from '@/components/charts/TrendCharts';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

type Spend = Record<'channels' | 'posts' | 'crmNumbers' | 'bots' | 'crmAi' | 'boosts' | 'traffic', string>;
interface Month {
  month: string; partial: boolean;
  revenue: string; fees: string; netIn: string; ai: string; openrouter: string; google: string; aiOther: string; salaries: string; marketing: string; tech: string; other: string; tests: string; withdrawn: string;
  costs: string; gross: string; net: string; cumulative: string; grossMarginPct: string | null; netMarginPct: string | null;
  spending: Spend; payers: number; newUsers: number; returned: number; left: number | null; arpu: string | null;
  crmUsersPerDay: number; contentUsersPerDay: number;
  crmAiPaid: string; crmAiCost: string; crmAiEarned: string; crmAiMarkup: string | null;
  aiPaid: string; aiUsage: string; aiEarned: string; aiMarkup: string | null; postsAiPaid: string; postsAiCost: string; postsAiEarned: string; rent: string; rentCharges: number; product: string;
  signups: number | null; signupsDeposited: number | null; signupConversionPct: string | null; signupsActive: number | null;
  trafficClicks: number | null; trafficSubscriptions: number | null; trafficRegistrations: number | null; trafficFirstDeposits: number | null; trafficTeamRevenue: string | null;
  trafficEarned: string;
}
type MoneyKey = 'revenue' | 'fees' | 'netIn' | 'ai' | 'openrouter' | 'google' | 'aiOther' | 'salaries' | 'marketing' | 'tech' | 'other' | 'tests' | 'costs' | 'gross' | 'net' | 'crmAiPaid' | 'crmAiCost' | 'crmAiEarned' | 'aiPaid' | 'aiUsage' | 'aiEarned' | 'postsAiPaid' | 'postsAiCost' | 'postsAiEarned' | 'rent' | 'product' | 'withdrawn' | 'trafficEarned';
interface FinTable {
  months: Month[];
  balances?: Array<{ key: string; name: string; values: Array<string | null> }>;
  totals: (Record<MoneyKey, string> & Pick<Month, 'signups' | 'signupsDeposited' | 'signupConversionPct' | 'signupsActive' | 'trafficClicks' | 'trafficSubscriptions' | 'trafficRegistrations' | 'trafficFirstDeposits' | 'trafficTeamRevenue'> & { spending: Spend; users: number; grossMarginPct: string | null; netMarginPct: string | null; crmAiMarkup: string | null; aiMarkup: string | null; arpu: string | null }) | null;
}

type Kind = 'money' | 'cost' | 'signed' | 'count' | 'pct' | 'ratio' | 'num';
interface Row { label: string; hint?: string; kind: Kind; style?: 'total' | 'sub'; get: (m: Month) => string | number | null; total?: (tt: NonNullable<FinTable['totals']>, ms: Month[]) => string | number | null; hideIfZero?: boolean }

const fmtMonth = axisDate('month');
const N = (v: string | number | null | undefined) => Number(v ?? 0);
const sumN = (ms: Month[], f: (m: Month) => number | null) => ms.reduce((s, m) => s + (f(m) ?? 0), 0);

const SECTIONS: Array<{ title: string; rows: Row[]; collapsed?: boolean }> = [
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
      { label: t('AI'), hint: t('OpenRouter, Google Cloud and other AI'), kind: 'cost', get: (m) => m.ai, total: (tt) => tt.ai },
      { label: 'OpenRouter', kind: 'cost', style: 'sub', get: (m) => m.openrouter, total: (tt) => tt.openrouter, hideIfZero: true },
      { label: 'Google Cloud', kind: 'cost', style: 'sub', get: (m) => m.google, total: (tt) => tt.google, hideIfZero: true },
      { label: t('Other AI (xAI, Perplexity)'), kind: 'cost', style: 'sub', get: (m) => m.aiOther, total: (tt) => tt.aiOther, hideIfZero: true },
      { label: t('Salaries'), kind: 'cost', get: (m) => m.salaries, total: (tt) => tt.salaries },
      { label: t('Marketing'), kind: 'cost', get: (m) => m.marketing, total: (tt) => tt.marketing },
      { label: t('Tech (servers)'), kind: 'cost', get: (m) => m.tech, total: (tt) => tt.tech },
      { label: t('Other'), kind: 'cost', get: (m) => m.other, total: (tt) => tt.other },
      { label: t('Tests'), kind: 'cost', get: (m) => m.tests, total: (tt) => tt.tests },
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
    title: t('What the product earns'),
    rows: [
      { label: t('Customers paid for AI'), hint: t('CRM AI + AI posts, from their METRA balance'), kind: 'money', get: (m) => m.aiPaid, total: (tt) => tt.aiPaid },
      { label: t('AI cost us'), hint: t('Tokens actually used (not top-ups)'), kind: 'cost', get: (m) => m.aiUsage, total: (tt) => tt.aiUsage },
      { label: t('Net on AI'), kind: 'signed', style: 'total', get: (m) => m.aiEarned, total: (tt) => tt.aiEarned },
      { label: t('Markup'), hint: t('Paid ÷ cost'), kind: 'ratio', style: 'sub', get: (m) => m.aiMarkup, total: (tt) => tt.aiMarkup },
      { label: t('AI in CRM: net'), kind: 'signed', style: 'sub', get: (m) => m.crmAiEarned, total: (tt) => tt.crmAiEarned, hideIfZero: true },
      { label: t('AI posts: net'), kind: 'signed', style: 'sub', get: (m) => m.postsAiEarned, total: (tt) => tt.postsAiEarned, hideIfZero: true },
      { label: t('Platform rent'), hint: t('CRM numbers, bots, channels: no direct cost, all ours'), kind: 'signed', get: (m) => m.rent, total: (tt) => tt.rent },
      { label: t('Rent charges'), kind: 'count', style: 'sub', get: (m) => m.rentCharges, total: (_, ms) => sumN(ms, (m) => m.rentCharges) },
      { label: t('Earned on the product'), hint: t('Net on AI + platform rent'), kind: 'signed', style: 'total', get: (m) => m.product, total: (tt) => tt.product },
    ],
  },
  {
    title: t('Withdrawals'),
    rows: [
      { label: t('Withdrawn from TriBit'), hint: t('Moved to your wallet (transfers from TriBit)'), kind: 'money', get: (m) => m.withdrawn, total: (tt) => tt.withdrawn },
    ],
  },
  {
    title: t('Sign-ups'),
    rows: [
      { label: t('Registered'), hint: t('New METRA accounts that month'), kind: 'count', get: (m) => m.signups, total: (tt) => tt.signups },
      { label: t('Of them topped up'), hint: t('So far: grows while they start paying'), kind: 'count', style: 'sub', get: (m) => m.signupsDeposited, total: (tt) => tt.signupsDeposited },
      { label: t('Sign-up → deposit'), kind: 'pct', style: 'sub', get: (m) => m.signupConversionPct, total: (tt) => tt.signupConversionPct },
      { label: t('Of them still active'), hint: t('Spent in the last 30 days'), kind: 'count', style: 'sub', get: (m) => m.signupsActive, total: (tt) => tt.signupsActive },
    ],
  },
  {
    title: t('Teams\' traffic'),
    collapsed: true,
    rows: [
      { label: t('Clicks'), kind: 'count', get: (m) => m.trafficClicks, total: (tt) => tt.trafficClicks },
      { label: t('Channel subscribers'), hint: t('Joined minus left'), kind: 'count', get: (m) => m.trafficSubscriptions, total: (tt) => tt.trafficSubscriptions },
      { label: t('Registrations'), kind: 'count', get: (m) => m.trafficRegistrations, total: (tt) => tt.trafficRegistrations },
      { label: t('First deposits'), kind: 'count', get: (m) => m.trafficFirstDeposits, total: (tt) => tt.trafficFirstDeposits },
      { label: t('Teams\' revenue'), hint: t('Their money, not ours'), kind: 'money', style: 'sub', get: (m) => m.trafficTeamRevenue, total: (tt) => tt.trafficTeamRevenue },
      { label: t('We earned on traffic'), hint: t('Charged per lead, since 13 Dec'), kind: 'signed', get: (m) => m.trafficEarned, total: (tt) => tt.trafficEarned },
    ],
  },
  {
    title: t('Users'),
    collapsed: true,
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
    collapsed: true,
    rows: [
      { label: t('AI in CRM funnels'), kind: 'money', get: (m) => m.spending.crmAi, total: (tt) => tt.spending.crmAi },
      { label: t('CRM: Telegram numbers ($45/mo)'), kind: 'money', get: (m) => m.spending.crmNumbers, total: (tt) => tt.spending.crmNumbers },
      { label: t('CRM: bots ($25/mo)'), kind: 'money', get: (m) => m.spending.bots, total: (tt) => tt.spending.bots },
      { label: t('Channels ($10/mo)'), kind: 'money', get: (m) => m.spending.channels, total: (tt) => tt.spending.channels },
      { label: t('Posts and images'), kind: 'money', get: (m) => m.spending.posts, total: (tt) => tt.spending.posts },
      { label: t('Traffic: leads'), kind: 'money', get: (m) => m.spending.traffic, total: (tt) => tt.spending.traffic, hideIfZero: true },
      { label: t('Boosts and reactions'), kind: 'money', get: (m) => m.spending.boosts, total: (tt) => tt.spending.boosts, hideIfZero: true },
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

/** The fixed sections plus "Balances at the end of the month", one row per account (TriBit summed). */
function sectionsOf(d: FinTable) {
  const out = [...SECTIONS];
  const at = out.findIndex((x) => x.title === t('Withdrawals'));
  if (d.balances?.length) {
    out.splice(at + 1, 0, {
      title: t('Balances at the end of the month'),
      rows: d.balances.map((b) => ({
        label: b.name, kind: 'money' as Kind, get: (m: Month) => b.values[d.months.indexOf(m)] ?? null,
        total: () => b.values.at(-1) ?? null,
      })),
    });
  }
  return out;
}

function toCsv(d: FinTable) {
  const esc = (s: string) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [[t('Row'), ...d.months.map((m) => m.month), t('Total')].join(';')];
  for (const s of sectionsOf(d)) {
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
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(SECTIONS.map((x) => [x.title, !x.collapsed])));
  const isOpen = (title: string) => open[title] ?? true;
  return (
    <>
      <PageHeader title={t('Financial table')}
        description={t('Month by month: money in, costs by category, profit, withdrawals from TriBit and where the money is. Click a section title to open or close it.')}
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
              {sectionsOf(d).map((s) => (
                <tbody key={s.title}>
                  <tr>
                    <td colSpan={d.months.length + 2} className="sticky left-0 bg-surface px-2 pb-1.5 pt-4">
                      <button type="button" onClick={() => setOpen((o) => ({ ...o, [s.title]: !isOpen(s.title) }))} aria-expanded={isOpen(s.title)}
                        className="flex items-center gap-1 rounded px-2 text-[12px] font-semibold uppercase tracking-wider text-brand-700 hover:text-brand-800">
                        <ChevronRight className={cn('size-3.5 transition-transform', isOpen(s.title) && 'rotate-90')} strokeWidth={2.4} />{s.title}
                      </button>
                    </td>
                  </tr>
                  {isOpen(s.title) && s.rows.filter((r) => !r.hideIfZero || (r.total && N(r.total(d.totals!, d.months)) !== 0)).map((r) => {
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
