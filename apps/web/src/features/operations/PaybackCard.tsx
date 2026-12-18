import { useQuery } from '@tanstack/react-query';
import { Alert, Breakdown, Card, CardHeader, Skeleton } from '@/components/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { PaybackChart } from '@/components/charts/TrendCharts';
import { SERIES } from '@/components/charts/theme';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { intlLocale, t } from '@/lib/i18n';

interface PaybackMonth { month: string; invested: string; revenue: string; costs: string; profit: string; cumInvested: string; cumProfit: string; position: string }
type Payback = { hasData: false } | {
  hasData: true; invested: string; earned: string; distributed: string; position: string; paidBackPct: string | null; paidBackIn: string | null;
  stillToPayThisMonth: string; positionAfterThisMonth: string; pace: string | null; paceMonths: string[]; remaining: string; monthsLeft: number | null; lastMonth: { month: string; profit: string; monthsLeft: number | null } | null; months: PaybackMonth[];
};

// Under the 'partners' key: recording a contribution or an expense refreshes it.
export const usePayback = () => useQuery({ queryKey: ['partners', 'payback'], queryFn: () => api.get<Payback>('/partners/payback') });

const n = Number;
const signed = (v: number) => `${v > 0 ? '+' : ''}${formatMoney(v)}`;
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(intlLocale, { month: 'long', year: 'numeric' });

/** Have we paid back what the owners put in, and how is the business doing overall. */
export function PaybackCard() {
  const q = usePayback();
  const p = q.data;
  if (!p) return <Card className="mb-5 p-5"><Skeleton className="h-40" /></Card>;
  if (!p.hasData) return null;
  const pos = n(p.position), after = n(p.positionAfterThisMonth);
  const done = pos >= 0 && n(p.invested) > 0;
  const pct = p.paidBackPct === null ? null : Math.min(100, n(p.paidBackPct));
  const rows = p.months.map((m) => ({ ...m, period: `${m.month}-01`, invested_n: n(m.cumInvested), earned_n: n(m.cumProfit) }));

  return (
    <div className="mb-5 grid gap-5">
      <Card>
        <CardHeader title={t('Payback')}
          tip={t('What the owners put in (Contributions below) against the net profit the business has earned since the start. Contributions are capital: they do not change monthly profit.')} />
        <div className="grid gap-6 px-5 pb-5 lg:grid-cols-2">
          <div>
            <Breakdown rows={[
              { label: t('Earned since the start'), value: signed(n(p.earned)), tone: n(p.earned) < 0 ? 'negative' : 'positive', hint: t('net profit of all months: revenue − every expense, salaries included') },
              { label: t('Invested by the owners'), value: formatMoney(n(p.invested)), op: '−' },
              { label: done ? t('Paid back, in plus by') : t('Still to pay back'), value: done ? signed(pos) : formatMoney(-pos), op: '=', tone: done ? 'positive' : 'negative' },
            ]} />
            {pct !== null && (
              <div className="mt-4">
                <div className="mb-1 flex justify-between text-[12.5px] text-ink-muted"><span>{t('Paid back')}</span><span className="font-medium text-ink tabular">{pct.toFixed(0)}%</span></div>
                <div className="h-2.5 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: SERIES.profit }} />
                </div>
              </div>
            )}
          </div>
          <div className="grid content-start gap-3">
            <Breakdown rows={[
              { label: t('Now'), value: signed(pos), tone: pos < 0 ? 'negative' : 'positive' },
              { label: t('Still to pay this month'), value: formatMoney(n(p.stillToPayThisMonth)), op: '−', hint: t('salaries, servers and other payments due by the month end') },
              { label: t('After this month'), value: signed(after), op: '=', tone: after < 0 ? 'negative' : 'positive' },
            ]} />
            <div className="text-[13px] text-ink-muted">
              {done ? (
                <Alert tone="info">{t('The investment is paid back{0}. Everything earned from now on is profit on top.', { 0: p.paidBackIn ? ` (${monthName(p.paidBackIn)})` : '' })}</Alert>
              ) : p.pace === null ? null : n(p.pace) > 0 && p.monthsLeft !== null ? (
                <Alert tone="info">{t('Average net profit of the last {0} months: {1} a month. At this pace the rest ({2}) is paid back in about {3} months.', { 0: p.paceMonths.length, 1: formatMoney(n(p.pace)), 2: formatMoney(n(p.remaining)), 3: p.monthsLeft })}</Alert>
              ) : (
                <Alert tone="warning">{t('Average net profit of the last {0} months: {1} a month. At this pace the investment is not being paid back yet.', { 0: p.paceMonths.length, 1: formatMoney(n(p.pace)) })}</Alert>
              )}
              {!done && p.lastMonth && p.paceMonths.length > 1 && (
                <p className="mt-2 text-[12.5px] text-ink-muted">{p.lastMonth.monthsLeft !== null
                  ? t('At the pace of {0} alone ({1}) — about {2} months.', { 0: monthName(p.lastMonth.month), 1: signed(n(p.lastMonth.profit)), 2: p.lastMonth.monthsLeft })
                  : t('{0} alone: {1}.', { 0: monthName(p.lastMonth.month), 1: signed(n(p.lastMonth.profit)) })}</p>
              )}
            </div>
          </div>
        </div>
      </Card>

      <ChartFrame title={t('Invested vs earned, month by month')}
        tip={t('Both are running totals. Where the green line crosses the orange one, the investment is paid back.')}
        legend={[{ label: t('Invested'), color: SERIES.costs }, { label: t('Earned since the start'), color: SERIES.profit }]}
        table={{
          columns: [
            { key: 'month', label: t('Month') },
            { key: 'invested', label: t('Put in'), numeric: true, format: (v) => (n(v) ? formatMoney(n(v)) : '—') },
            { key: 'revenue', label: t('Revenue'), numeric: true, format: (v) => formatMoney(n(v)) },
            { key: 'costs', label: t('Expenses'), numeric: true, format: (v) => formatMoney(n(v)) },
            { key: 'profit', label: t('Net profit'), numeric: true, format: (v) => signed(n(v)) },
            { key: 'cumProfit', label: t('Earned since the start'), numeric: true, format: (v) => signed(n(v)) },
            { key: 'position', label: t('Minus / plus'), numeric: true, format: (v) => signed(n(v)) },
          ],
          rows: [...rows].reverse(),
        }}>
        <PaybackChart data={rows.map((r) => ({ period: r.period, invested: r.invested_n, earned: r.earned_n }))} />
      </ChartFrame>
    </div>
  );
}
