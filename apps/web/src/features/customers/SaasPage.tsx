import { useMemo, useState } from 'react';
import { Alert, Breakdown, Card, CardHeader, KpiCard, PageHeader, PageLoader, Spinner } from '@/components/ui';
import type { ReactNode } from 'react';
import { BarList } from '@/components/charts/BarList';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { CustomerMovementChart, MOVEMENT, MrrChart } from '@/components/charts/SaasCharts';
import { cn } from '@/lib/cn';
import { formatMoney, formatPercent } from '@/lib/format';
import { useReference } from '@/features/finance/api';
import { useSaas, type Metric, type Saas, type SaasKpi } from './api';
import { t, intlLocale } from '@/lib/i18n';

type Fmt = 'money' | 'pct' | 'count' | 'ratio' | 'months';
const fmt = (v: number, f: Fmt) =>
  f === 'money' ? formatMoney(v) : f === 'pct' ? formatPercent(v) : f === 'ratio' ? `${v.toFixed(1)}×` : f === 'months' ? `${v.toFixed(1)} mo` : String(v);

const KPIS: Array<{ key: SaasKpi; label: string; f: Fmt; explanation: string }> = [
  { key: 'mrr', label: t('MRR'), f: 'money', explanation: t('Monthly Recurring Revenue: what all paying subscriptions bring in per month today (annual plans ÷ 12 etc.). Trials excluded.') },
  { key: 'arr', label: t('ARR'), f: 'money', explanation: t('Annual Recurring Revenue = MRR × 12.') },
  { key: 'mrrGrowth', label: t('MRR growth'), f: 'pct', explanation: t('Change in MRR since the end of last month.') },
  { key: 'activeCustomers', label: t('Paying customers'), f: 'count', explanation: t('Customers with at least one subscription counting toward MRR today.') },
  { key: 'arpu', label: t('ARPU'), f: 'money', explanation: t('Average Revenue Per User: MRR ÷ paying customers.') },
  { key: 'customerChurn', label: t('Customer churn'), f: 'pct', explanation: t('Share of paying customers lost per month, averaged over the last complete months: customers lost ÷ customers at the start of each month.') },
  { key: 'revenueChurn', label: t('Revenue churn'), f: 'pct', explanation: t('Share of MRR lost per month from customers who left, over the last complete months.') },
  { key: 'ltv', label: t('LTV'), f: 'money', explanation: t('Lifetime Value (estimate): how much an average customer pays before leaving = ARPU ÷ monthly churn. Needs observed churn.') },
  { key: 'cac', label: t('CAC'), f: 'money', explanation: t('Customer Acquisition Cost: marketing spend (Marketing department or campaign-linked expenses) ÷ new paying customers, over the last complete months.') },
  { key: 'ltvToCac', label: t('LTV : CAC'), f: 'ratio', explanation: t('How many times a customer pays back what it cost to win them. Around 3× or more is generally considered healthy.') },
  { key: 'paybackMonths', label: t('CAC payback'), f: 'months', explanation: t('Months of a customer’s revenue (ARPU) needed to recover their acquisition cost.') },
  { key: 'trials', label: t('Trials'), f: 'count', explanation: t('Subscriptions currently in a free trial. They are not in MRR.') },
];

function MetricCard({ m, label, f, explanation, good, details }: { m: Metric; label: string; f: Fmt; explanation: string; good?: 'up' | 'down'; details?: ReactNode }) {
  if (m.status !== 'ok') return <KpiCard label={label} explanation={explanation} value={null} insufficientData footnote={m.reason} details={details} />;
  const tone = good && label === t("MRR growth") ? (m.value >= 0 ? 'text-positive' : 'text-negative') : '';
  return <KpiCard label={label} explanation={explanation} value={<span className={tone}>{label === 'MRR growth' && m.value > 0 ? '+' : ''}{fmt(m.value, f)}</span>} footnote={m.basis} details={details} />;
}

const mon = (m: string) => new Date(m + 'T00:00:00').toLocaleDateString(intlLocale, { month: 'short', year: 'numeric' });
const val = (m: Metric, f: Fmt) => (m.status === 'ok' ? fmt(m.value, f) : '—');

/** Each metric written out with the months it is built from. */
function metricDetails(d: Saas): Partial<Record<SaasKpi, ReactNode>> {
  const k = d.kpis;
  const prepaid = d.model === 'prepaid';
  const basis = d.series.filter((m) => !m.partial).slice(-(d.basisMonths || 3));
  const last = d.series.filter((m) => !m.partial).slice(-3);
  const lost = basis.reduce((s, m) => s + m.churnedCustomers, 0), start = basis.reduce((s, m) => s + m.startCustomers, 0);
  const newC = basis.reduce((s, m) => s + m.newCustomers, 0), mkt = basis.reduce((s, m) => s + m.marketingSpend, 0);
  return {
    mrr: <Breakdown rows={[{ label: prepaid ? t('Revenue of the last 30 days') : t('Sum of paying subscriptions per month'), value: val(k.mrr, 'money'), op: '=' }]}
      note={prepaid ? t('METRA customers top up a balance, so monthly revenue = what came in over the last 30 days.') : undefined} />,
    arr: <Breakdown rows={[{ label: t('MRR'), value: val(k.mrr, 'money') }, { label: '× 12', value: '' }, { label: t('ARR'), value: val(k.arr, 'money'), op: '=' }]} />,
    mrrGrowth: <Breakdown rows={last.map((m) => ({ label: mon(m.month), value: formatMoney(m.mrr) }))} note={t('Change of monthly revenue against the last complete month.')} />,
    activeCustomers: <Breakdown rows={[...last.map((m) => ({ label: mon(m.month), value: String(m.activeCustomers) })), { label: prepaid ? t('Last 30 days') : t('Today'), value: val(k.activeCustomers, 'count'), op: '=' as const }]}
      note={prepaid ? t('Users who topped up in that month.') : undefined} />,
    arpu: <Breakdown rows={[{ label: t('MRR'), value: val(k.mrr, 'money') }, { label: t('÷ paying customers'), value: val(k.activeCustomers, 'count') }, { label: t('ARPU'), value: val(k.arpu, 'money'), op: '=' }]} />,
    customerChurn: <Breakdown rows={[
      ...basis.map((m) => ({ label: mon(m.month), value: m.customerChurnPct === null ? '—' : `${m.churnedCustomers} / ${m.startCustomers} = ${formatPercent(m.customerChurnPct)}` })),
      { label: t('Average'), value: val(k.customerChurn, 'pct'), op: '=' as const },
    ]} note={t('Left = paid the month before, did not pay this month ({0} of {1}).', { 0: lost, 1: start })} />,
    revenueChurn: <Breakdown rows={[
      ...basis.map((m) => ({ label: mon(m.month), value: m.revenueChurnPct === null ? '—' : `${formatMoney(m.churnedMrr)} / ${formatMoney(m.startMrr)}` })),
      { label: t('Average'), value: val(k.revenueChurn, 'pct'), op: '=' as const },
    ]} note={t('Money that users who left had paid the month before.')} />,
    ltv: <Breakdown rows={[{ label: t('ARPU'), value: val(k.arpu, 'money') }, { label: t('÷ monthly churn'), value: val(k.customerChurn, 'pct') }, { label: t('LTV'), value: val(k.ltv, 'money'), op: '=' }]}
      note={t('How much an average user pays before leaving.')} />,
    cac: <Breakdown rows={[{ label: t('Marketing spend'), value: formatMoney(mkt) }, { label: t('÷ new users'), value: String(newC) }, { label: t('CAC'), value: val(k.cac, 'money'), op: '=' }]}
      note={t('Last {0} complete months. Record marketing under the Marketing category to get it.', { 0: basis.length })} />,
    ltvToCac: <Breakdown rows={[{ label: t('LTV'), value: val(k.ltv, 'money') }, { label: t('÷ CAC'), value: val(k.cac, 'money') }, { label: t('LTV : CAC'), value: val(k.ltvToCac, 'ratio'), op: '=' }]} />,
    paybackMonths: <Breakdown rows={[{ label: t('CAC'), value: val(k.cac, 'money') }, { label: t('÷ ARPU'), value: val(k.arpu, 'money') }, { label: t('CAC payback'), value: val(k.paybackMonths, 'months'), op: '=' }]} />,
  };
}

export function SaasPage() {
  const [months, setMonths] = useState(12);
  const q = useSaas(months);
  const { data: ref_ } = useReference();
  const d = q.data;
  const productName = useMemo(() => new Map((ref_?.products ?? []).map((p) => [p.id, p.name])), [ref_]);

  if (q.isPending) return <PageLoader />;
  if (!d) return <Alert>{t('Could not load SaaS analytics.')}</Alert>;
  // Charts start at the first month with any subscription activity (the table keeps every month).
  const first = d.series.findIndex((m) => m.mrr > 0 || m.newCustomers + m.reactivatedCustomers + m.churnedCustomers > 0);
  const charted = first < 0 ? d.series : d.series.slice(first);
  const movement = charted.map((m) => ({ month: m.month, gained: m.newCustomers + m.reactivatedCustomers, lost: m.churnedCustomers, partial: m.partial }));
  const empty = d.kpis.mrr.status !== 'ok' && d.series.every((m) => m.mrr === 0);
  const det = metricDetails(d);

  return (
    <>
      <PageHeader
        title={t('SaaS Analytics')}
        description={t('Subscription health: recurring revenue, customers won and lost, and what a customer is worth. Built from the subscriptions on each customer.')}
        actions={<>
          {q.isFetching && <Spinner className="size-4" />}
          <div role="radiogroup" aria-label={t('Range')} className="inline-flex rounded-lg border border-border bg-surface p-0.5">
            {[6, 12, 24].map((n) => (
              <button key={n} role="radio" aria-checked={n === months} onClick={() => setMonths(n)}
                className={cn('rounded-md px-3 py-1 text-[13px] font-medium', n === months ? 'bg-brand-600 text-white' : 'text-ink-muted hover:text-ink')}>{n} {t('mo')}</button>
            ))}
          </div>
        </>}
      />
      {d.model === 'prepaid' && <div className="mb-4"><Alert tone="info">{t('METRA has no subscriptions: customers top up a balance. So MRR = revenue of the last 30 days; a paying customer = a METRA user who topped up in the month (current month: last 30 days); churn = paid last month but not this one. Past months show their full revenue.')}</Alert></div>}
      {empty && <div className="mb-4"><Alert tone="info">{t('No subscriptions yet. Add customers and their subscriptions under Customers — these metrics are calculated from them.')}</Alert></div>}

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {KPIS.filter((k) => !(d.model === 'prepaid' && k.key === 'trials')).map((k) => <MetricCard key={k.key} m={d.kpis[k.key]} label={k.label} f={k.f} explanation={k.explanation} good={k.key === 'mrrGrowth' ? 'up' : undefined} details={det[k.key]} />)}
      </div>

      <div className="mb-5 grid gap-5 xl:grid-cols-2">
        <ChartFrame title={t('MRR')} tip={t('MRR at the end of each month; the last point is today.')} empty={empty ? t("No subscription history yet.") : undefined}
          table={{ columns: [
            { key: 'month', label: t('Month'), format: (v) => new Date(String(v) + 'T00:00:00').toLocaleDateString(intlLocale, { month: 'short', year: 'numeric' }) },
            { key: 'mrr', label: t('MRR'), numeric: true, format: (v) => formatMoney(v as number) },
            { key: 'arpu', label: t('ARPU'), numeric: true, format: (v) => (v === null ? '—' : formatMoney(v as number)) },
            { key: 'activeCustomers', label: t('Customers'), numeric: true },
          ], rows: d.series }}>
          <MrrChart data={charted} />
        </ChartFrame>
        <ChartFrame title={t('Customers won and lost')} tip={t('New and returning paying customers vs customers whose subscriptions ended, per month.')}
          empty={empty ? t("No subscription history yet.") : undefined}
          legend={[{ label: t('New & returning'), color: MOVEMENT.gained }, { label: t('Churned'), color: MOVEMENT.lost }]}
          table={{ columns: [
            { key: 'month', label: t('Month'), format: (v) => new Date(String(v) + 'T00:00:00').toLocaleDateString(intlLocale, { month: 'short', year: 'numeric' }) },
            { key: 'newCustomers', label: t('New'), numeric: true },
            { key: 'reactivatedCustomers', label: t('Returning'), numeric: true },
            { key: 'churnedCustomers', label: t('Churned'), numeric: true },
            { key: 'customerChurnPct', label: t('Churn %'), numeric: true, format: (v) => (v === null ? '—' : formatPercent(v as number)) },
            { key: 'marketingSpend', label: t('Marketing'), numeric: true, format: (v) => formatMoney(v as number) },
          ], rows: d.series }}>
          <CustomerMovementChart data={movement} />
        </ChartFrame>
      </div>

      {d.model !== 'prepaid' && <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title={t('MRR by product')} tip={t('Today’s MRR split by the product of each subscription.')} />
          {d.mrrByProduct.length
            ? <BarList items={d.mrrByProduct.map((p) => ({ name: productName.get(p.productId) ?? 'Unknown', value: p.value }))} />
            : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('No paying subscriptions.')}</p>}
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title={t('How these numbers are calculated')} />
          <ul className="space-y-2 px-5 pb-5 text-[13px] text-ink-muted">
            <li>{t('A subscription counts toward MRR from its start date (or the end of its trial) until its end date. Trials never count.')}</li>
            <li>{t('Churn, LTV and CAC use the last {0} complete months — the current month is still in progress.', { 0: d.basisMonths || '…' })}</li>
            <li>{t('Price changes on an existing subscription are not tracked over time: history uses the current price.')}</li>
            <li>{t('CAC counts expenses in the')} <b>{t('Marketing')}</b> {t('department or linked to a campaign. Record marketing costs there to get CAC.')}</li>
            <li>{t('When something is missing (e.g. no churn yet, or a currency without an exchange rate) the metric shows “Insufficient data” instead of a guess.')}</li>
          </ul>
        </Card>
      </div>}
    </>
  );
}
