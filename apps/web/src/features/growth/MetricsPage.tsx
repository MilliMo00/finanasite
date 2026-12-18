import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Alert, Breakdown, Card, CardHeader, KpiCard, PageHeader, PageLoader, PeriodFilter, Spinner, Table, TabPanel, Tabs, TBody, Td, Th, THead, Tr, type PeriodValue,
} from '@/components/ui';
import { axisDate } from '@/components/charts/TrendCharts';
import { AXIS_TEXT, GRID, SERIES } from '@/components/charts/theme';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney } from '@/lib/format';
import { intlLocale, t } from '@/lib/i18n';
import { useMetrics, type Metrics, type SignupNumbers } from './api';
import { SummaryTab } from './SummaryTab';
import { MetraUsersView } from '@/features/metra/MetraUsers';
import { MetraAnalytics } from '@/features/metra/MetraAnalytics';
import { MetraRawData } from '@/features/metra/MetraPage';

const int = (n: number) => n.toLocaleString(intlLocale);
const pctText = (v: string | null) => (v === null ? '—' : `${v}%`);
const change = (cur: number, prev: number, goodWhen: 'up' | 'down' = 'up') => (prev > 0 ? { value: ((cur - prev) / prev) * 100, label: t('vs previous period'), goodWhen } : null);
const monthName = (m: string) => {
  const s = new Date(`${m}-01T00:00:00`).toLocaleDateString(intlLocale, { month: 'short', year: '2-digit' }).replace(/\s*г\.?$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;

/** Two count series per day on one axis (same unit: people). */
function DailyCounts({ data, series }: { data: Array<Record<string, number | string>>; series: Array<{ key: string; name: string; color: string }> }) {
  const fmt = axisDate('day');
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} barGap={2} barCategoryGap="24%" margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="day" tickFormatter={fmt} {...axisProps} minTickGap={16} />
        <YAxis allowDecimals={false} {...axisProps} width={40} />
        <Tooltip cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} content={({ active, payload, label }) => active && payload?.length ? (
          <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
            <div className="mb-1 font-medium text-ink">{formatDate(String(label))}</div>
            {payload.map((p) => (
              <div key={String(p.dataKey)} className="flex items-center justify-between gap-6 text-ink-muted">
                <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} />{p.name}</span>
                <span className="font-medium text-ink tabular">{int(Number(p.value))}</span>
              </div>
            ))}
          </div>
        ) : null} />
        <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12, color: AXIS_TEXT }} />
        {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** A step of a funnel: count, share of the first step, share of the previous step. */
function Funnel({ steps }: { steps: Array<{ label: string; value: number; hint?: string }> }) {
  const top = steps[0]?.value ?? 0;
  return (
    <ul className="grid gap-3 px-5 py-4">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1]!.value : null;
        const w = top > 0 ? Math.max(2, (s.value / top) * 100) : 0;
        return (
          <li key={s.label}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 font-medium text-ink">{s.label}{s.hint && <span className="block text-[11.5px] font-normal text-ink-faint">{s.hint}</span>}</span>
              <span className="shrink-0 tabular text-ink">
                <span className="font-semibold">{int(s.value)}</span>
                {prev !== null && <span className="ml-2 text-[12px] text-ink-subtle">{prev > 0 ? t('{0}% of the step above', { 0: ((s.value / prev) * 100).toFixed(1) }) : '—'}</span>}
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-muted"><div className="h-2 rounded-full bg-brand-600" style={{ width: `${w}%` }} /></div>
          </li>
        );
      })}
    </ul>
  );
}

function NotYet({ what }: { what: 'signups' | 'traffic' }) {
  return (
    <Alert tone="info">
      {what === 'signups'
        ? t('METRA has not sent sign-ups yet. They appear after the next synchronization with METRA (every 30 minutes), once METRA\'s export includes them.')
        : t('METRA has not sent traffic yet. It appears after the next synchronization with METRA (every 30 minutes), once METRA\'s export includes it.')}
    </Alert>
  );
}

function SignupsTab({ d }: { d: Metrics }) {
  const s = d.signups, cur = s.current, prev = s.previous;
  if (!d.available.signups) return <NotYet what="signups" />;
  const active = (x: SignupNumbers) => x.activeDeposited + x.activeWithoutDeposit;
  return (
    <>
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Sign-ups')} explanation={t('New METRA accounts registered in the period (admins and support excluded).')}
          value={int(cur.signups)} change={change(cur.signups, prev.signups)} />
        <KpiCard label={t('Topped up')} explanation={t('Of the people who registered in the period, how many have ever topped up their balance (so far: the number grows as they pay).')}
          value={int(cur.deposited)} footnote={t('{0} of sign-ups', { 0: pctText(cur.conversionPct) })}
          details={<Breakdown rows={[
            { label: t('Registered'), value: int(cur.signups) },
            { label: t('Topped up at least once'), value: int(cur.deposited) },
            { op: '=', label: t('Sign-up → deposit'), value: pctText(cur.conversionPct) },
          ]} note={t('Previous period: {0}', { 0: pctText(prev.conversionPct) })} />} />
        <KpiCard label={t('Still active')} explanation={t('Of the people who registered in the period, how many spent from their balance in the last 30 days.')}
          value={int(active(cur))} footnote={t('{0} with a top-up · {1} without', { 0: int(cur.activeDeposited), 1: int(cur.activeWithoutDeposit) })} />
        <KpiCard label={t('New paying users')} explanation={t('People whose very first top-up was in this period, whenever they registered.')}
          value={int(s.firstPayments.current.users)} change={change(s.firstPayments.current.users, s.firstPayments.previous.users)}
          footnote={Number(s.firstPayments.current.firstTopups) ? t('first top-ups {0}', { 0: formatMoney(s.firstPayments.current.firstTopups) }) : undefined} />
      </div>

      <div className="mb-5 grid gap-5 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader title={t('Funnel')} tip={t('People who registered in the selected period and what they did after.')} />
          <Funnel steps={[
            { label: t('Registered'), value: cur.signups },
            { label: t('Topped up'), value: cur.deposited },
            { label: t('Topped up and still active'), value: cur.activeDeposited, hint: t('spent in the last 30 days') },
          ]} />
          <p className="border-t border-border px-5 py-3 text-[12px] text-ink-subtle">
            {t('Active without a top-up: {0}. They use what is free or a bonus; they are the ones to convert.', { 0: int(cur.activeWithoutDeposit) })}
          </p>
        </Card>
        <Card className="xl:col-span-3">
          <CardHeader title={t('Sign-ups per day')} tip={t('Bars by registration day. "Topped up" = of that day\'s sign-ups, how many have paid since.')} />
          <div className="px-3 pb-2 pt-3">
            {s.daily.length ? <DailyCounts data={s.daily} series={[
              { key: 'signups', name: t('Sign-ups'), color: SERIES.revenue },
              { key: 'deposited', name: t('Topped up'), color: SERIES.profit },
            ]} /> : <p className="py-16 text-center text-[13px] text-ink-subtle">{t('No sign-ups in this period.')}</p>}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title={t('By registration month')}
          tip={t('Each row = people who registered that month. Topped up and active are as of today, so a month keeps improving while its users start paying. Retention = still active of those who topped up.')} />
        <Table>
          <THead><tr>
            <Th>{t('Month')}</Th><Th numeric>{t('Sign-ups')}</Th><Th numeric>{t('Topped up')}</Th><Th numeric>{t('Sign-up → deposit')}</Th>
            <Th numeric>{t('Active with a top-up')}</Th><Th numeric>{t('Active without')}</Th><Th numeric>{t('Retention')}</Th>
          </tr></THead>
          <TBody>
            {[...s.cohorts].reverse().map((c) => (
              <Tr key={c.month}>
                <Td className="whitespace-nowrap font-medium">{monthName(c.month)}{c.partial && <span className="ml-1.5 text-[11.5px] font-normal text-ink-faint">{t('in progress')}</span>}</Td>
                <Td numeric>{int(c.signups)}</Td>
                <Td numeric>{int(c.deposited)}</Td>
                <Td numeric className="font-medium">{pctText(c.conversionPct)}</Td>
                <Td numeric>{int(c.activeDeposited)}</Td>
                <Td numeric className="text-ink-muted">{int(c.activeWithoutDeposit)}</Td>
                <Td numeric>{pctText(c.retainedPct)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {d.available.signupsCheckedAt && (
          <p className="border-t border-border px-5 py-3 text-[12px] text-ink-faint">{t('Topped up and active as of {0}; recalculated by METRA once a day.', { 0: formatDate(d.available.signupsCheckedAt.slice(0, 10)) })}</p>
        )}
      </Card>
    </>
  );
}

function TrafficTab({ d }: { d: Metrics }) {
  const tr = d.traffic, cur = tr.current, prev = tr.previous, earn = tr.metraEarns.current;
  if (!d.available.traffic) return <NotYet what="traffic" />;
  return (
    <>
      <p className="mb-4 text-[12.5px] text-ink-subtle">{t('Traffic is counted from {0}: billing for it started that day, before it was free.', { 0: formatDate(d.available.trafficBillingFrom) })}</p>
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Clicks')} explanation={t('Clicks on the teams\' landing pages tracked by METRA.')} value={int(cur.clicks)} change={change(cur.clicks, prev.clicks)} />
        <KpiCard label={t('Channel subscribers')} explanation={t('Joined the teams\' channels minus those who left.')}
          value={int(cur.netSubscriptions)} change={change(cur.netSubscriptions, prev.netSubscriptions)}
          footnote={t('+{0} joined · −{1} left', { 0: int(cur.subscriptions), 1: int(cur.unsubscribes) })} />
        <KpiCard label={t('First deposits (teams)')} explanation={t('First deposits the teams reported through METRA (postbacks), with redeposits after them.')}
          value={int(cur.firstDeposits)} change={change(cur.firstDeposits, prev.firstDeposits)}
          footnote={t('{0} registrations · {1} redeposits', { 0: int(cur.registrations), 1: int(cur.redeposits) })} />
        <KpiCard label={t('METRA earned on traffic tools')} explanation={t('What METRA charged the teams for leads in the period (Traffic billing). This is our money; the deposits below are the teams\' money.')}
          value={formatMoney(earn.total)} change={change(Number(earn.total), Number(tr.metraEarns.previous.total))}
          footnote={earn.charges ? t('{0} leads charged · up to {1} teams a day', { 0: int(earn.charges), 1: int(earn.payingUsersMax) }) : undefined} />
      </div>

      <div className="mb-5 grid gap-5 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader title={t('Teams\' funnel')} tip={t('All teams together. Each step\'s share is of the step above.')} />
          <Funnel steps={[
            { label: t('Clicks'), value: cur.clicks },
            { label: t('Joined a channel'), value: cur.subscriptions },
            { label: t('Registrations'), value: cur.registrations },
            { label: t('First deposits'), value: cur.firstDeposits },
          ]} />
          <div className="border-t border-border px-5 py-3">
            <Breakdown rows={[
              { label: t('Teams\' revenue (first deposits)'), value: formatMoney(cur.fdRevenue) },
              { label: t('Teams\' revenue (redeposits)'), value: formatMoney(cur.rdRevenue), op: '+' },
              { op: '=', label: t('Teams\' revenue'), value: formatMoney(cur.teamRevenue) },
            ]} note={[
              cur.rates.revenuePerFd && t('{0} per first deposit', { 0: formatMoney(cur.rates.revenuePerFd) }),
              cur.rates.unsubscribePct && t('{0}% of joiners left', { 0: cur.rates.unsubscribePct }),
              t('This is the teams\' money, not METRA\'s.'),
            ].filter(Boolean).join(' · ')} />
          </div>
        </Card>
        <Card className="xl:col-span-3">
          <CardHeader title={t('Per day')} tip={t('Channel joins and registrations the teams got each day.')} />
          <div className="px-3 pb-2 pt-3">
            {tr.daily.length ? <DailyCounts data={tr.daily} series={[
              { key: 'subscriptions', name: t('Joined a channel'), color: SERIES.revenue },
              { key: 'registrations', name: t('Registrations'), color: SERIES.costs },
              { key: 'firstDeposits', name: t('First deposits'), color: SERIES.profit },
            ]} /> : <p className="py-16 text-center text-[13px] text-ink-subtle">{t('No traffic in this period.')}</p>}
          </div>
        </Card>
      </div>

      <Card className="mb-5">
        <CardHeader title={t('By month')} tip={t('All teams. Our income = what METRA charged for leads that month.')} />
        <div className="overflow-x-auto">
          <Table>
            <THead><tr>
              <Th>{t('Month')}</Th><Th numeric>{t('Clicks')}</Th><Th numeric>{t('Subscribers')}</Th><Th numeric>{t('Click → join')}</Th><Th numeric>{t('Registrations')}</Th>
              <Th numeric>{t('First deposits')}</Th><Th numeric>{t('Reg → FD')}</Th><Th numeric>{t('Teams\' revenue')}</Th><Th numeric>{t('Our income')}</Th>
            </tr></THead>
            <TBody>
              {[...tr.byMonth].reverse().map((m) => (
                <Tr key={m.month}>
                  <Td className="whitespace-nowrap font-medium">{monthName(m.month)}{m.partial && <span className="ml-1.5 text-[11.5px] font-normal text-ink-faint">{t('in progress')}</span>}</Td>
                  <Td numeric>{int(m.clicks)}</Td>
                  <Td numeric>{int(m.netSubscriptions)}</Td>
                  <Td numeric className="text-ink-muted">{pctText(m.rates.subscribePerClickPct)}</Td>
                  <Td numeric>{int(m.registrations)}</Td>
                  <Td numeric>{int(m.firstDeposits)}</Td>
                  <Td numeric className="text-ink-muted">{pctText(m.rates.fdPerRegistrationPct)}</Td>
                  <Td numeric>{Number(m.teamRevenue) ? formatMoney(m.teamRevenue) : '—'}</Td>
                  <Td numeric className={cn('font-medium', Number(m.metraEarned) > 0 && 'text-positive')}>{Number(m.metraEarned) ? formatMoney(m.metraEarned) : '—'}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      </Card>
      <Alert tone="info">{t('Per team and per traffic source (utm_source) is not in METRA\'s export yet: the numbers are for all teams together. Ask the technician to add a breakdown by team and source to signups_daily / traffic_daily, and it will show here.')}</Alert>
    </>
  );
}

const TABS = ['summary', 'users', 'departments', 'signups', 'traffic', 'data'] as const;
type Tab = (typeof TABS)[number];
/** Tabs that follow the period filter at the top; the others have their own period. */
const PERIOD_TABS: Tab[] = ['summary', 'signups', 'traffic'];

/**
 * Everything measured about METRA in one place: the whole picture first, then users, the CRM and
 * Content departments, sign-ups and conversion, the teams' traffic and the raw METRA data.
 */
export function MetricsPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'summary';
  const go = (v: string) => { setParams(v === 'summary' ? {} : { tab: v }, { replace: true }); window.scrollTo({ top: 0 }); };
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const q = useMetrics(period);
  const needsMetrics = tab === 'summary' || tab === 'signups' || tab === 'traffic';
  return (
    <>
      <PageHeader title={t('Metrics')} description={t('The whole picture of METRA: money, what the product earns, users, CRM and Content, sign-ups and traffic.')} />
      <Tabs value={tab} onValueChange={go} tabs={[
        { value: 'summary', label: t('The whole picture') },
        { value: 'users', label: t('Users') },
        { value: 'departments', label: t('CRM and Content') },
        { value: 'signups', label: t('Sign-ups and conversion') },
        { value: 'traffic', label: t('Traffic') },
        { value: 'data', label: t('METRA data') },
      ]}>
        {PERIOD_TABS.includes(tab) && (
          <div className="mb-4 flex items-center gap-3"><PeriodFilter value={period} onChange={setPeriod} />{q.isFetching && <Spinner className="size-4" />}</div>
        )}
        {needsMetrics && (q.isPending ? <PageLoader /> : q.isError || !q.data ? <Alert>{t('Could not load the metrics.')}</Alert> : <>
          <TabPanel value="summary"><SummaryTab period={period} m={q.data} go={go} /></TabPanel>
          <TabPanel value="signups"><SignupsTab d={q.data} /></TabPanel>
          <TabPanel value="traffic"><TrafficTab d={q.data} /></TabPanel>
        </>)}
        <TabPanel value="users"><MetraUsersView /></TabPanel>
        <TabPanel value="departments"><MetraAnalytics /></TabPanel>
        <TabPanel value="data"><MetraRawData /></TabPanel>
      </Tabs>
    </>
  );
}
