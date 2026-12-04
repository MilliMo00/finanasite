import { useQuery } from '@tanstack/react-query';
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

/** Since the first record: revenue → what the product earns → before salaries → net, plus month by month. */
export function SummaryCard() {
  const q = useQuery({ queryKey: ['overview', 'summary'], queryFn: () => api.get<Summary>('/overview/summary') });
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
    </Card>
  );
}
