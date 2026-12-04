import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, CalendarClock, Plus, Receipt, TrendingUp } from 'lucide-react';
import {
  Alert, Badge, Button, Card, CardHeader, EmptyState, KpiCard, PageHeader, PageLoader, PeriodFilter, Skeleton, StatusBadge,
  type PeriodValue,
} from '@/components/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { BarList } from '@/components/charts/BarList';
import { axisDate, CustomerGrowthChart, ProfitChart, RevenueCostsChart } from '@/components/charts/TrendCharts';
import { SERIES } from '@/components/charts/theme';
import { api } from '@/lib/api';
import { formatDate, formatMoney, formatPercent } from '@/lib/format';
import { qs } from '@/features/finance/api';
import { useMe } from '@/features/auth/useAuth';
import { AlertList } from '@/features/reports/AlertList';
import type { FinAlert } from '@/features/reports/api';
import { t, intlLocale } from '@/lib/i18n';
import { DepartmentsOverview } from '@/features/metra/MetraAnalytics';
import { SummaryCard } from './SummaryCard';

type Metric = { status: 'ok'; value: number; basis?: string } | { status: 'insufficient_data'; reason: string };
interface Overview {
  period: { from: string; to: string };
  bucket: 'day' | 'month';
  hasAnyTransactions: boolean;
  kpis: {
    revenue: { value: number; change: number | null; refunds: number };
    expenses: { value: number; change: number | null; paymentFees: number };
    netProfit: { value: number; change: number | null };
    profitMargin: Metric; mrr: Metric; arr: Metric;
    activeCustomers: { value: number; total: number; basis?: 'metra' };
    cashBalance: Metric;
    upcomingExpenses: { value: number; days: number; count: number };
  };
  series: Array<{ period: string; revenue: number; expenses: number; profit: number }>;
  revenueByProduct: Array<{ name: string; value: number }>;
  expensesByCategory: Array<{ name: string; value: number }>;
  customerGrowth: Array<{ period: string; newCustomers: number; totalCustomers: number }>;
  recentTransactions: Array<{ type: 'income' | 'expense'; id: string; date: string; description: string; amountUsd: number; status: string }>;
  upcoming: Array<{ kind: 'planned' | 'recurring'; id: string; name: string; dueOn: string; amount: string; currency: string; amountUsd: number | null; overdue: boolean }>;
  alerts: FinAlert[];
}

const change = (c: number | null, goodWhen: 'up' | 'down' = 'up') => (c === null ? null : { value: c, label: t('vs previous period'), goodWhen });
const metricValue = (m: Metric, fmt: (n: number) => string) => (m.status === 'ok' ? fmt(m.value) : null);

export function OverviewPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const [period, setPeriod] = useState<PeriodValue>({ preset: '30d' });
  const customReady = period.preset !== 'custom' || (period.from && period.to);
  const q = useQuery({
    queryKey: ['overview', period],
    queryFn: () => api.get<Overview>(`/overview${qs({ preset: period.preset, from: period.from, to: period.to })}`),
    enabled: !!customReady,
    placeholderData: keepPreviousData,
  });
  const o = q.data;

  return (
    <>
      <PageHeader
        title={t('Overview')}
        description={t('The whole business at a glance. Every number is calculated from the records you\'ve entered.')}
        actions={<PeriodFilter value={period} onChange={setPeriod} />}
      />
      {q.isError && <div className="mb-4"><Alert>{(q.error as Error).message}</Alert></div>}
      {!o ? (
        q.isPending && customReady ? <PageLoader /> : <Card><EmptyState title={t('Choose a period')} description={t('Select both dates of the custom period.')} /></Card>
      ) : (
        <div className={q.isFetching ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
          {!o.hasAnyTransactions && (
            <Card className="mb-6 p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-[16px] font-semibold">{t('Welcome to Business Hub')}</h2>
                  <p className="mt-1 max-w-2xl text-[13.5px] text-ink-subtle">
                    {t('Start by adding your accounts in Finance, then record income and expenses — manually or by importing CSV files. The dashboard fills in automatically.')}
                  </p>
                </div>
                {canWrite && (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Link to="/finance"><Button variant="secondary">{t('Add accounts')}</Button></Link>
                    <Link to="/income?new=1"><Button variant="secondary"><Plus className="size-4" />{t('Income')}</Button></Link>
                    <Link to="/expenses?new=1"><Button><Plus className="size-4" />{t('Expense')}</Button></Link>
                  </div>
                )}
              </div>
            </Card>
          )}

          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5" aria-label={t('Key figures')}>
            <KpiCard label={t('Total Revenue')} icon={<TrendingUp className="size-4" />}
              explanation={t('All money customers paid you in this period (completed payments), minus refunds. Pending payments are not included.')}
              value={formatMoney(o.kpis.revenue.value)} change={change(o.kpis.revenue.change)}
              footnote={o.kpis.revenue.refunds ? `after ${formatMoney(o.kpis.revenue.refunds)} refunds` : undefined} />
            <KpiCard label={t('Total Expenses')} icon={<Receipt className="size-4" />}
              explanation={t('Everything the business paid in this period: paid expenses plus payment-processing fees. Planned and upcoming costs are not included.')}
              value={formatMoney(o.kpis.expenses.value)} change={change(o.kpis.expenses.change, 'down')}
              footnote={o.kpis.expenses.paymentFees ? t('incl. {0} payment fees', { 0: formatMoney(o.kpis.expenses.paymentFees) }) : undefined} />
            <KpiCard label={t('Net Profit')} explanation={t('Revenue minus expenses: what the business actually earned in this period. Negative means a loss.')}
              value={<span className={o.kpis.netProfit.value < 0 ? 'text-negative' : ''}>{formatMoney(o.kpis.netProfit.value)}</span>}
              change={change(o.kpis.netProfit.change)} />
            <KpiCard label={t('Profit Margin')} explanation={t('How many cents of every revenue dollar you keep as profit. 25% means $0.25 profit per $1 of revenue.')}
              value={metricValue(o.kpis.profitMargin, (n) => formatPercent(n))} insufficientData={o.kpis.profitMargin.status !== 'ok'}
              footnote={o.kpis.profitMargin.status !== 'ok' ? o.kpis.profitMargin.reason : undefined} />
            <KpiCard label={t('Cash Balance')} explanation={t('Money currently in all your active accounts and wallets, valued in USD at the latest exchange rates. Not affected by the period filter.')}
              value={metricValue(o.kpis.cashBalance, (n) => formatMoney(n))} insufficientData={o.kpis.cashBalance.status !== 'ok'}
              footnote={o.kpis.cashBalance.status !== 'ok' ? o.kpis.cashBalance.reason : t('today')} />
            <KpiCard label={t('MRR')} explanation={t('Monthly Recurring Revenue: what all active subscriptions bring in per month (yearly plans count as 1/12). It shows predictable income.')}
              value={metricValue(o.kpis.mrr, (n) => formatMoney(n))} insufficientData={o.kpis.mrr.status !== 'ok'}
              footnote={o.kpis.mrr.status !== 'ok' ? o.kpis.mrr.reason : o.kpis.mrr.basis === 'last 30 days' ? t('revenue of the last 30 days (METRA top-ups)') : t('today')} />
            <KpiCard label={t('ARR')} explanation={t('Annual Recurring Revenue = MRR × 12. What subscriptions would bring in over a year if nothing changes.')}
              value={metricValue(o.kpis.arr, (n) => formatMoney(n))} insufficientData={o.kpis.arr.status !== 'ok'} />
            <KpiCard label={t('Active Customers')} explanation={o.kpis.activeCustomers.basis === 'metra' ? t('METRA users who topped up their balance in the last 30 days.') : t('Customers whose status is Active right now.')}
              value={o.kpis.activeCustomers.value} footnote={o.kpis.activeCustomers.basis === 'metra' ? t('topped up in 30 days · {0} customers ever paid', { 0: o.kpis.activeCustomers.total }) : t('{0} customers in total', { 0: o.kpis.activeCustomers.total })} />
            <KpiCard label={t('Upcoming Expenses')} icon={<CalendarClock className="size-4" />}
              explanation={t('Planned and recurring payments due in the next {0} days. Not yet counted as expenses.', { 0: o.kpis.upcomingExpenses.days })}
              value={formatMoney(o.kpis.upcomingExpenses.value)} footnote={t('{0} payments · next {1} days', { 0: o.kpis.upcomingExpenses.count, 1: o.kpis.upcomingExpenses.days })} />
          </section>

          <SummaryCard />

          {o.alerts.length > 0 && <AlertsCard alerts={o.alerts} />}

          <DepartmentsOverview />

          <section className="mt-6 grid gap-6 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <ChartFrame
                title={t('Revenue vs costs')}
                tip={t('Bars show money in (revenue) and money out (expenses + fees) for each day or month.')}
                legend={[{ label: t('Revenue'), color: SERIES.revenue }, { label: t('Costs'), color: SERIES.costs }]}
                empty={!o.hasAnyTransactions && t("No transactions yet.")}
                table={{
                  columns: [
                    { key: 'period', label: t('Period'), format: (v) => axisDate(o.bucket)(String(v)) },
                    { key: 'revenue', label: t('Revenue'), numeric: true, format: (v) => formatMoney(v as number) },
                    { key: 'expenses', label: t('Costs'), numeric: true, format: (v) => formatMoney(v as number) },
                    { key: 'profit', label: t('Profit'), numeric: true, format: (v) => formatMoney(v as number) },
                  ],
                  rows: o.series,
                }}
              >
                <RevenueCostsChart data={o.series} bucket={o.bucket} />
              </ChartFrame>
            </div>
            <ChartFrame title={t('Profit')} tip={t('Revenue minus costs per period. Below the zero line means a loss.')}
              empty={!o.hasAnyTransactions && t("No transactions yet.")}
              table={{ columns: [{ key: 'period', label: t('Period'), format: (v) => axisDate(o.bucket)(String(v)) }, { key: 'profit', label: t('Profit'), numeric: true, format: (v) => formatMoney(v as number) }], rows: o.series }}>
              <ProfitChart data={o.series} bucket={o.bucket} />
            </ChartFrame>
          </section>

          <section className="mt-6 grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
            <ChartFrame title={t('Revenue by product')} tip={t('Which products brought in the money in this period.')} empty={!o.revenueByProduct.length && t("No revenue in this period.")}>
              <BarList items={o.revenueByProduct} />
            </ChartFrame>
            <ChartFrame title={t('Expenses by category')} tip={t('Where the money went in this period.')} empty={!o.expensesByCategory.length && t("No expenses in this period.")}>
              <BarList items={o.expensesByCategory} />
            </ChartFrame>
            <ChartFrame title={t('Customer growth')} tip={t('Total number of customers over time, based on registration dates.')}
              empty={!o.customerGrowth.some((c) => c.totalCustomers > 0) && t("No customers yet.")}
              table={{ columns: [{ key: 'period', label: t('Period'), format: (v) => axisDate(o.bucket)(String(v)) }, { key: 'newCustomers', label: t('New'), numeric: true }, { key: 'totalCustomers', label: t('Total'), numeric: true }], rows: o.customerGrowth }}>
              <CustomerGrowthChart data={o.customerGrowth} bucket={o.bucket} />
            </ChartFrame>
          </section>

          <section className="mt-6 grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title={t('Recent transactions')} actions={<Link to="/income" className="text-[13px] font-medium text-brand-700 hover:underline">{t('View all')}</Link>} />
              {!o.recentTransactions.length ? <EmptyState title={t('Nothing recorded yet')} /> : (
                <ul className="divide-y divide-border">
                  {o.recentTransactions.map((tt) => (
                    <li key={`${tt.type}-${tt.id}`} className="flex items-center gap-3 px-5 py-3">
                      <span className={`rounded-full p-1.5 ${tt.amountUsd >= 0 ? 'bg-positive-soft text-positive' : 'bg-surface-muted text-ink-subtle'}`}>
                        {tt.amountUsd >= 0 ? <ArrowDownLeft className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium">{tt.description}</div>
                        <div className="text-xs text-ink-subtle">{formatDate(tt.date)}</div>
                      </div>
                      {!['completed', 'paid'].includes(tt.status) && <StatusBadge status={tt.status} />}
                      <span className={`text-[13.5px] font-medium tabular ${tt.amountUsd >= 0 ? 'text-positive' : 'text-ink'}`}>
                        {tt.amountUsd >= 0 ? '+' : '−'}{formatMoney(Math.abs(tt.amountUsd))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <CardHeader title={t('Upcoming payments')} tip={t('Planned expenses and recurring bills due soon. They are expectations, not expenses, until paid.')} />
              {!o.upcoming.length ? <EmptyState title={t('Nothing due in the next 30 days')} description={t('Recurring bills and planned expenses due soon will appear here.')} /> : (
                <ul className="divide-y divide-border">
                  {o.upcoming.map((u, i) => (
                    <li key={`${u.kind}-${u.id}-${i}`} className="flex items-center gap-3 px-5 py-3">
                      <div className="w-14 shrink-0 text-center">
                        <div className={`text-xs font-medium uppercase ${u.overdue ? 'text-negative' : 'text-ink-subtle'}`}>{new Date(u.dueOn + 'T00:00:00').toLocaleDateString(intlLocale, { month: 'short' })}</div>
                        <div className="text-[17px] font-semibold leading-tight">{new Date(u.dueOn + 'T00:00:00').getDate()}</div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium">{u.name}</div>
                        <div className="flex gap-1.5 text-xs"><Badge>{u.kind === 'planned' ? t('Planned') : t('Recurring')}</Badge>{u.overdue && <Badge tone="negative">{t('Overdue')}</Badge>}</div>
                      </div>
                      <span className="text-[13.5px] font-medium tabular">{u.amountUsd !== null ? formatMoney(u.amountUsd) : formatMoney(u.amount, u.currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </div>
      )}
      {q.isPending && !o && customReady && <Skeleton className="h-4" />}
    </>
  );
}

function AlertsCard({ alerts }: { alerts: Overview['alerts'] }) {
  return (
    <Card className="mt-6">
      <CardHeader title={t('Financial alerts')} tip={t('Things that may need your attention, detected from your records.')} />
      <AlertList alerts={alerts} />
    </Card>
  );
}
