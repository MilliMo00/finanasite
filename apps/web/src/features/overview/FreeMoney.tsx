import { useQuery } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import { Breakdown, KpiCard } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

type Kind = 'salary' | 'bonus' | 'recurring' | 'planned' | 'distribution';
export interface FreeMoney {
  asOf: string;
  monthEnd: string;
  cash: string;
  prepaidAi: string;
  toPay: string;
  byKind: Record<Kind, string>;
  items: Array<{ kind: Kind; name: string; dueOn: string | null; amountUsd: string }>;
  free: string;
  monthProfit: string;
  monthAfterPayments: string;
  unvalued: string[];
}

// Under the 'overview' key, so any change to money (expenses, payments, accounts…) refreshes it.
export const useFreeMoney = () => useQuery({ queryKey: ['overview', 'free-money'], queryFn: () => api.get<FreeMoney>('/overview/free-money') });

const KIND_LABEL: Record<Kind, string> = {
  salary: 'Salaries still to pay', bonus: 'Profit-share bonus (estimate)', recurring: 'Recurring payments', planned: 'Planned expenses', distribution: 'Approved payouts to partners',
};
const signed = (n: number) => `${n > 0 ? '+' : ''}${formatMoney(n)}`;

/** How free money is made up: cash − every payment still due this month, then the month on its own. */
export function FreeMoneyDetails({ f }: { f: FreeMoney }) {
  const kinds = (Object.keys(KIND_LABEL) as Kind[]).filter((k) => Number(f.byKind[k]) > 0);
  const names = (k: Kind) => f.items.filter((i) => i.kind === k)
    .map((i) => `${i.kind === 'bonus' ? t(i.name) : i.name}${i.kind === 'bonus' ? '' : ` ${formatMoney(Number(i.amountUsd))}`}${i.dueOn && i.kind !== 'salary' && i.kind !== 'bonus' ? ` · ${formatDate(i.dueOn)}` : ''}`).join(', ');
  return (
    <div className="grid gap-3">
      <Breakdown rows={[
        { label: t('Cash on accounts'), value: formatMoney(Number(f.cash)), hint: Number(f.prepaidAi) > 0 ? t('without the prepaid AI balance ({0}), it can only pay for AI', { 0: formatMoney(Number(f.prepaidAi)) }) : undefined },
        ...kinds.map((k) => ({ label: t(KIND_LABEL[k]), value: formatMoney(Number(f.byKind[k])), hint: names(k), op: '−' as const })),
        ...(kinds.length ? [] : [{ label: t('Nothing else to pay this month'), value: formatMoney(0), op: '−' as const }]),
        { label: t('Free money'), value: formatMoney(Number(f.free)), op: '=' as const, tone: Number(f.free) < 0 ? 'negative' as const : 'positive' as const },
      ]} />
      <Breakdown rows={[
        { label: t('Net profit this month so far'), value: signed(Number(f.monthProfit)) },
        { label: t('Still to pay by {0}', { 0: formatDate(f.monthEnd) }), value: formatMoney(Number(f.toPay)), op: '−' },
        { label: t('This month after payments'), value: signed(Number(f.monthAfterPayments)), op: '=', tone: Number(f.monthAfterPayments) < 0 ? 'negative' : 'positive' },
      ]} note={<>
        {t('Free money is what you can spend on tests and the like without missing a salary or a bill. The second sum is the month on its own: a minus means this month is covered by money left from earlier months.')}
        {f.unvalued.length > 0 && <> {t('No exchange rate for {0}: those amounts are left out.', { 0: f.unvalued.join(', ') })}</>}
      </>} />
    </div>
  );
}

/** KPI card: free money now, with the calculation on hover. */
export function FreeMoneyKpi({ label = 'Free money' }: { label?: string }) {
  const q = useFreeMoney();
  const f = q.data;
  const free = Number(f?.free ?? 0);
  return (
    <KpiCard label={t(label)} icon={<Wallet className="size-4" />}
      explanation={t('Cash on accounts minus everything still to pay by the end of this month: salaries, servers, planned expenses, payouts. What is left can go to tests.')}
      value={f ? <span className={free < 0 ? 'text-negative' : ''}>{formatMoney(free)}</span> : '…'}
      details={f && <FreeMoneyDetails f={f} />}
      footnote={f && t('{0} on accounts − {1} to pay by {2}', { 0: formatMoney(Number(f.cash)), 1: formatMoney(Number(f.toPay)), 2: formatDate(f.monthEnd) })} />
  );
}
