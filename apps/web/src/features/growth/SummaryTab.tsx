import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { Card, InfoTip, Skeleton, type PeriodValue } from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { qs } from '@/features/finance/api';
import { formatMoney } from '@/lib/format';
import { intlLocale, t } from '@/lib/i18n';
import { useAiEconomics } from '@/features/overview/AiEarningsCard';
import { useMetraUsers } from '@/features/metra/MetraUsers';
import { useFreeMoney } from '@/features/overview/FreeMoney';
import { DEPT_COLOR } from '@/features/metra/MetraAnalytics';
import type { Metrics } from './api';

type Metric = { status: 'ok'; value: number } | { status: 'insufficient_data'; reason: string };
interface OverviewKpis {
  kpis: {
    revenue: { value: number; change: number | null };
    expenses: { value: number; change: number | null };
    netProfit: { value: number; change: number | null };
    profitMargin: Metric; cashBalance: Metric;
  };
}

const int = (n: number) => n.toLocaleString(intlLocale);
const pctChange = (cur: number, prev: number) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);
const signed = (n: number) => `${n > 0 ? '+' : ''}${formatMoney(n)}`;

/** One number: label, value, an optional change vs the previous period and a hint. */
function Tile({ label, value, change, goodWhen = 'up', hint, tip, tone }: {
  label: string; value: ReactNode; change?: number | null; goodWhen?: 'up' | 'down'; hint?: ReactNode; tip?: string; tone?: 'positive' | 'negative';
}) {
  const good = change == null ? true : goodWhen === 'up' ? change >= 0 : change <= 0;
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex items-center gap-1 text-[12.5px] text-ink-subtle">{label}{tip && <InfoTip>{tip}</InfoTip>}</div>
      <div className={cn('mt-0.5 truncate text-[22px] font-semibold leading-tight tabular', tone === 'positive' && 'text-positive', tone === 'negative' && 'text-negative')}>{value}</div>
      <div className="mt-0.5 flex min-h-4 flex-wrap items-center gap-x-2 text-[12px]">
        {change != null && Number.isFinite(change) && (
          <span className={cn('inline-flex items-center font-medium', good ? 'text-positive' : 'text-negative')}>
            {change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}{Math.abs(change).toFixed(0)}%
          </span>
        )}
        {hint && <span className="truncate text-ink-faint">{hint}</span>}
      </div>
    </div>
  );
}

/** A block of tiles with a title and a link to the tab with the details. */
function Block({ title, sub, onMore, children, cols = 4, accent }: { title: string; sub?: string; onMore?: () => void; children: ReactNode; cols?: 3 | 4 | 5; accent?: string }) {
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink">{accent && <span className="size-2.5 rounded-sm" style={{ background: accent }} />}{title}</h3>
          {sub && <p className="text-[12px] text-ink-faint">{sub}</p>}
        </div>
        {onMore && <button type="button" onClick={onMore} className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-brand-700 hover:underline">{t('Details')}<ArrowRight className="size-3.5" /></button>}
      </div>
      <div className={cn('grid grid-cols-2 divide-border [&>*]:border-border sm:divide-x', { 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4', 5: 'sm:grid-cols-5' }[cols])}>{children}</div>
    </Card>
  );
}

/** The whole picture on one screen: money, product, users, departments, growth and traffic. */
export function SummaryTab({ period, m, go }: { period: PeriodValue; m: Metrics; go: (tab: string) => void }) {
  const ov = useQuery({
    queryKey: ['overview', period],
    queryFn: () => api.get<OverviewKpis>(`/overview${qs({ preset: period.preset, from: period.from, to: period.to })}`),
    placeholderData: keepPreviousData,
    enabled: period.preset !== 'custom' || (!!period.from && !!period.to),
  });
  const ai = useAiEconomics(period);
  const users = useMetraUsers();
  const fm = useFreeMoney().data;
  const k = ov.data?.kpis, a = ai.data, u = users.data;
  const s = m.signups, tr = m.traffic;
  const loading = <div className="col-span-full p-5"><Skeleton className="h-16" /></div>;

  return (
    <div className="grid gap-5">
      <Block cols={5} title={t('Money')} sub={t('Top-ups through TriBit and every expense, for the period')}>
        {!k ? loading : <>
          <Tile label={t('Top-ups')} value={formatMoney(k.revenue.value)} change={k.revenue.change} />
          <Tile label={t('Expenses')} value={formatMoney(k.expenses.value)} change={k.expenses.change} goodWhen="down" />
          <Tile label={t('Net profit')} value={signed(k.netProfit.value)} change={k.netProfit.change} tone={k.netProfit.value < 0 ? 'negative' : 'positive'}
            hint={k.profitMargin.status === 'ok' ? t('margin {0}%', { 0: k.profitMargin.value.toFixed(0) }) : undefined} />
          <Tile label={t('Cash on accounts')} value={k.cashBalance.status === 'ok' ? formatMoney(k.cashBalance.value) : '—'} hint={t('now, all accounts')} />
          <Tile label={t('Free money')} value={fm ? formatMoney(Number(fm.free)) : '—'} tone={fm && Number(fm.free) < 0 ? 'negative' : undefined}
            tip={t('Cash on accounts minus everything still to pay by the end of this month: salaries, servers, planned expenses, payouts. What is left can go to tests.')}
            hint={fm ? t('this month after payments {0}', { 0: signed(Number(fm.monthAfterPayments)) }) : undefined} />
        </>}
      </Block>

      <Block title={t('What the product earns')} sub={t('Kept after AI cost: net on AI + platform rent (DMs, bots, channels, traffic leads)')}>
        {!a ? loading : <>
          <Tile label={t('Net on AI')} value={signed(Number(a.net))} change={pctChange(Number(a.net), Number(a.previous.net))}
            hint={a.markup ? t('markup ×{0}', { 0: Number(a.markup).toFixed(2) }) : undefined} />
          <Tile label={t('Platform rent')} value={signed(Number(a.rent.revenue))} change={pctChange(Number(a.rent.revenue), Number(a.previous.rent.revenue))}
            hint={t('{0} charges', { 0: int(a.rent.charges) })} />
          <Tile label={t('Traffic (leads)')} value={signed(Number(a.rent.parts.traffic?.revenue ?? 0))} hint={t('since 13 Dec')} />
          <Tile label={t('Earned on the product')} value={signed(Number(a.product))} change={pctChange(Number(a.product), Number(a.previous.product))}
            tone={Number(a.product) < 0 ? 'negative' : 'positive'} />
        </>}
      </Block>

      <Block title={t('Users')} sub={t('Who pays for METRA, as of today')} onMore={() => go('users')}>
        {!u ? loading : <>
          <Tile label={t('Paying users in total')} value={int(u.totals.total)} hint={t('{0} sleeping · {1} gone', { 0: u.totals.sleeping, 1: u.totals.lost })} />
          <Tile label={t('Active now')} value={int(u.totals.active)} hint={t('paid in the last 30 days')} />
          <Tile label={t('New in 30 days')} value={int(u.totals.newLast30)} hint={t('first payment')} />
          <Tile label={t('Returning')} value={int(u.totals.returning)} hint={t('paid in 2+ months')} />
        </>}
      </Block>

      <>
        {(['crm', 'content'] as const).map((dept) => (
          <Block key={dept} title={dept === 'crm' ? 'CRM' : t('Content')} accent={DEPT_COLOR[dept]} sub={t('Last 30 days')} onMore={() => go('departments')}>
            {!u ? loading : <>
              <Tile label={t('Users per day')} value={u.departments[dept].usersAvg7} hint={t('7-day average · yesterday {0}', { 0: u.departments[dept].usersYesterday })} />
              <Tile label={t('Customers spent')} value={formatMoney(u.departments[dept].revenue30)} />
              {dept === 'crm' ? <>
                <Tile label={t('CRM accounts')} value={int(u.departments.crm.connections.crmAccounts)} hint={t('paid')} />
                <Tile label={t('Bots')} value={int(u.departments.crm.connections.bots)} hint={t('paid')} />
              </> : <>
                <Tile label={t('Channels')} value={int(u.departments.content.connections.channels)} hint={t('paid')} />
                <Tile label={t('Posts')} value={int(u.departments.content.connections.posts)} />
              </>}
            </>}
          </Block>
        ))}
      </>

      <Block title={t('Sign-ups')} sub={t('People who registered in the period and what they did after')} onMore={() => go('signups')}>
        {!m.available.signups ? <p className="col-span-full px-5 py-4 text-[13px] text-ink-subtle">{t('No sign-ups from METRA yet.')}</p> : <>
          <Tile label={t('Sign-ups')} value={int(s.current.signups)} change={pctChange(s.current.signups, s.previous.signups)} />
          <Tile label={t('Sign-up → deposit')} value={s.current.conversionPct === null ? '—' : `${s.current.conversionPct}%`}
            hint={t('{0} topped up', { 0: int(s.current.deposited) })} />
          <Tile label={t('Still active')} value={int(s.current.activeDeposited + s.current.activeWithoutDeposit)}
            hint={t('{0} with a top-up · {1} without', { 0: int(s.current.activeDeposited), 1: int(s.current.activeWithoutDeposit) })} />
          <Tile label={t('New paying users')} value={int(s.firstPayments.current.users)} change={pctChange(s.firstPayments.current.users, s.firstPayments.previous.users)}
            hint={t('first top-up in the period')} />
        </>}
      </Block>

      <Block title={t('Traffic')} sub={t('The teams\' traffic through METRA, counted from 13 Dec (billing start)')} onMore={() => go('traffic')}>
        {!m.available.traffic ? <p className="col-span-full px-5 py-4 text-[13px] text-ink-subtle">{t('No traffic in this period.')}</p> : <>
          <Tile label={t('Clicks')} value={int(tr.current.clicks)} change={pctChange(tr.current.clicks, tr.previous.clicks)} />
          <Tile label={t('Channel subscribers')} value={int(tr.current.netSubscriptions)} hint={t('+{0} joined · −{1} left', { 0: int(tr.current.subscriptions), 1: int(tr.current.unsubscribes) })} />
          <Tile label={t('First deposits (teams)')} value={int(tr.current.firstDeposits)} hint={t('teams\' revenue {0}', { 0: formatMoney(tr.current.teamRevenue) })} />
          <Tile label={t('METRA earned on traffic tools')} value={signed(Number(tr.metraEarns.current.total))} tone="positive"
            hint={t('{0} leads charged', { 0: int(tr.metraEarns.current.charges) })} />
        </>}
      </Block>
    </div>
  );
}
