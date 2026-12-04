import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useForecast, type Forecast } from '@/features/planning/api';
import { Card, CardHeader, Skeleton } from '@/components/ui';
import { axisDate } from '@/components/charts/TrendCharts';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

interface Row {
  month: string; revenue: string; ai: string; fees: string; gross: string; infra: string; marketing: string; other: string;
  beforeSalaries: string; team: string; net: string; cumulative: string;
}
interface Summary {
  from: string | null; months: Row[];
  totals: (Omit<Row, 'month' | 'cumulative'> & { profitableMonths: number }) | null;
}
const N = Number;
const fmtMonth = axisDate('month');
const signed = (v: string | number) => `${N(v) > 0 ? '+' : ''}${formatMoney(v)}`;

const HORIZON = 12;

/**
 * "If things stay as they are": the base forecast (same as Planning → Forecast) for the next 12
 * months, added to the result so far — when the running total turns positive and where it ends.
 */
function Projection({ net, f }: { net: string; f: Forecast }) {
  const sc = (k: 'base' | 'conservative' | 'aggressive') => f.scenarios[k];
  const base = sc('base');
  if (!base?.months.length) return null;
  const start = N(net);
  let run = start;
  let turns: string | null = null;
  for (const m of base.months) { run += m.profit; if (!turns && start < 0 && run >= 0) turns = m.month; }
  const after = (k: 'base' | 'conservative' | 'aggressive') => start + sc(k).summary.profit;
  const avg = (k: keyof (typeof base.months)[number]) => base.months.reduce((s, m) => s + Number(m[k]), 0) / base.months.length;
  const n = base.months.length;
  return (
    <div className="border-t border-border px-5 py-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-[14.5px] font-semibold">{t('Next {0} months at the current pace', { 0: n })}</h4>
        <Link to="/forecast" className="text-[13px] font-medium text-brand-700 hover:underline">{t('Change assumptions in Forecast')}</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
        <div>
          <div className="text-[12.5px] text-ink-subtle">{t('Per month')}</div>
          <div className={cn('text-[20px] font-semibold tabular', avg('profit') < 0 ? 'text-negative' : 'text-positive')}>{signed(avg('profit'))}</div>
          <div className="text-[12px] text-ink-faint">{t('revenue {0} − costs {1}', { 0: formatMoney(avg('revenue')), 1: formatMoney(avg('costs')) })}</div>
        </div>
        <div>
          <div className="text-[12.5px] text-ink-subtle">{t('Over {0} months', { 0: n })}</div>
          <div className={cn('text-[20px] font-semibold tabular', base.summary.profit < 0 ? 'text-negative' : 'text-positive')}>{signed(base.summary.profit)}</div>
          <div className="text-[12px] text-ink-faint">{t('cautious {0} · optimistic {1}', { 0: signed(sc('conservative').summary.profit), 1: signed(sc('aggressive').summary.profit) })}</div>
        </div>
        <div>
          <div className="text-[12.5px] text-ink-subtle">{t('Total since the start, in {0} months', { 0: n })}</div>
          <div className={cn('text-[20px] font-semibold tabular', after('base') < 0 ? 'text-negative' : 'text-positive')}>{signed(after('base'))}</div>
          <div className="text-[12px] text-ink-faint">{t('now {0}', { 0: signed(start) })}</div>
        </div>
        <div>
          <div className="text-[12.5px] text-ink-subtle">{t('The total turns positive')}</div>
          <div className="text-[20px] font-semibold">{start >= 0 ? t('already') : turns ? fmtMonth(turns) : t('not within {0} months', { 0: n })}</div>
          <div className="text-[12px] text-ink-faint">{t('losses of the first months covered')}</div>
        </div>
      </div>
      <p className="mt-3 text-[12.5px] text-ink-subtle">
        {t('“Current pace” = the last months: {0} paying users, {1} new per month, {2}% leave, about {3} per user; AI {4}% of revenue, salaries {5} a month, servers and bills as recorded. If revenue keeps growing as in the last months, the result is closer to the optimistic one.', {
          0: Math.round(Number(base.assumptions.startingCustomers)), 1: Number(base.assumptions.newCustomersPerMonth), 2: Number(base.assumptions.churnRatePct).toFixed(0),
          3: formatMoney(Number(base.assumptions.arpu)), 4: Number(base.assumptions.aiCostPct).toFixed(0), 5: formatMoney(Number(base.assumptions.salariesMonthly)),
        })}
      </p>
    </div>
  );
}

/** Since the first record: revenue → what the product earns → before salaries → net, plus month by month. */
export function SummaryCard() {
  const q = useQuery({ queryKey: ['overview', 'summary'], queryFn: () => api.get<Summary>('/overview/summary') });
  const fc = useForecast(HORIZON);
  const s = q.data;
  if (q.isPending) return <Card className="mt-6 p-5"><Skeleton className="h-40" /></Card>;
  if (!s?.totals || !s.from) return null;
  const tt = s.totals;
  const steps: Array<{ label: string; value: string; kind: 'in' | 'out' | 'total'; hint?: string; hide?: boolean }> = [
    { label: t('Revenue (customer top-ups)'), value: tt.revenue, kind: 'in' },
    { label: t('AI (OpenRouter and others)'), value: tt.ai, kind: 'out' },
    { label: t('Payment fees'), value: tt.fees, kind: 'out', hide: N(tt.fees) === 0 },
    { label: t('Gross profit'), value: tt.gross, kind: 'total', hint: t('What the product itself earns: revenue minus AI and fees.') },
    { label: t('Servers and services'), value: tt.infra, kind: 'out' },
    { label: t('Marketing'), value: tt.marketing, kind: 'out', hide: N(tt.marketing) === 0 },
    { label: t('Other expenses'), value: tt.other, kind: 'out', hide: N(tt.other) === 0 },
    { label: t('Profit before salaries'), value: tt.beforeSalaries, kind: 'total', hint: t('What the business earns before paying the team.') },
    { label: t('Salaries and bonuses'), value: tt.team, kind: 'out' },
    { label: t('Net profit'), value: tt.net, kind: 'total', hint: t('What is left after everything. Same as Reports → Profit & loss.') },
  ];
  return (
    <Card className="mt-6">
      <CardHeader title={t('Results since the start ({0})', { 0: fmtMonth(`${s.from}-01`) })}
        tip={t('All months since the first record, independent of the period filter above. Every number is from your records: revenue from TriBit, AI from METRA, servers and salaries from expenses.')}
        description={t('Profitable months: {0} of {1}', { 0: tt.profitableMonths, 1: s.months.length })} />
      <div className="grid gap-6 px-5 pb-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <ol className="text-[13.5px]">
          {steps.filter((x) => !x.hide).map((x) => (
            <li key={x.label} className={cn('flex items-baseline justify-between gap-3 py-1.5', x.kind === 'total' && 'mt-1 border-t border-border pt-2.5 font-semibold')}>
              <span className={cn(x.kind === 'out' && 'pl-4 text-ink-muted')}>
                {x.kind === 'out' ? '− ' : x.kind === 'total' ? '= ' : ''}{x.label}
                {x.hint && <span className="block text-[12px] font-normal text-ink-subtle">{x.hint}</span>}
              </span>
              <span className={cn('tabular whitespace-nowrap', x.kind === 'total' && (N(x.value) < 0 ? 'text-negative' : 'text-positive'), x.kind === 'total' && 'text-[15px]')}>
                {x.kind === 'out' ? `−${formatMoney(x.value)}` : x.kind === 'total' ? signed(x.value) : formatMoney(x.value)}
              </span>
            </li>
          ))}
        </ol>
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full border-collapse text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-border text-[11.5px] uppercase tracking-wider text-ink-subtle">
                <th className="py-2 pr-3 text-left font-medium">{t('Month')}</th>
                <th className="px-2 py-2 text-right font-medium">{t('Revenue')}</th>
                <th className="px-2 py-2 text-right font-medium">{t('Gross profit')}</th>
                <th className="px-2 py-2 text-right font-medium">{t('Before salaries')}</th>
                <th className="px-2 py-2 text-right font-medium">{t('Net')}</th>
                <th className="py-2 pl-2 text-right font-medium">{t('Running total')}</th>
              </tr>
            </thead>
            <tbody>
              {s.months.map((r) => (
                <tr key={r.month} className="border-b border-border/60">
                  <td className="whitespace-nowrap py-1.5 pr-3">{fmtMonth(`${r.month}-01`)}</td>
                  <td className="px-2 py-1.5 text-right">{formatMoney(r.revenue)}</td>
                  {(['gross', 'beforeSalaries', 'net'] as const).map((k) => (
                    <td key={k} className={cn('px-2 py-1.5 text-right', N(r[k]) < 0 ? 'text-negative' : N(r[k]) > 0 ? 'text-positive' : '')}>{signed(r[k])}</td>
                  ))}
                  <td className={cn('py-1.5 pl-2 text-right font-medium', N(r.cumulative) < 0 ? 'text-negative' : 'text-positive')}>{signed(r.cumulative)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {fc.data && <Projection net={tt.net} f={fc.data} />}
    </Card>
  );
}
