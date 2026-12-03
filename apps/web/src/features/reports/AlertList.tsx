import { Link } from 'react-router';
import { AlertOctagon, AlertTriangle, ChevronRight, Info } from 'lucide-react';
import { Badge } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import { count, intlLocale, t, tName } from '@/lib/i18n';
import type { AlertLevel, FinAlert } from './api';

const monthName = (m: string | number) => new Date(`${String(m).slice(0, 7)}-01T00:00:00`).toLocaleDateString(intlLocale, { month: 'long', year: 'numeric' });
const usd = (v: string | number) => formatMoney(v);

/** Title + detail for each alert code, in the UI language. Unknown codes fall back to the code itself. */
export function alertText(a: FinAlert): { title: string; detail: string } {
  const p = a.params;
  switch (a.code) {
    case 'negative_balance': return { title: t('Negative balance: {0}', { 0: p.account }), detail: t('The account is below zero: {0}.', { 0: formatMoney(p.amount!, String(p.currency)) }) };
    case 'missing_rates': return { title: t('Missing exchange rates'), detail: t('Add a USD rate for {0} under Finance → Exchange rates.', { 0: p.currencies }) };
    case 'cash_runway': return { title: t('Cash may run out in {0}', { 0: monthName(p.month!) }), detail: t('In the base forecast, cash drops below zero within {0}. Review costs or plan funding.', { 0: count(Number(p.months), 'month', 'months') }) };
    case 'overdue_recurring': return { title: t('Overdue recurring payments: {0}', { 0: p.count }), detail: t('Not marked as paid or skipped: {0}', { 0: p.names }) };
    case 'overdue_planned': return { title: t('Overdue planned expenses: {0}', { 0: p.count }), detail: t('Due date has passed: {0}', { 0: p.names }) };
    case 'pending_income': return { title: t('Payments pending for over {0} days: {1}', { 0: p.days, 1: p.count }), detail: t('{0} not yet received. Mark them completed or failed.', { 0: usd(p.amount!) }) };
    case 'budget_over': return { title: t('{0} is over budget this month', { 0: tName(String(p.department)) }), detail: t('{0} spent of {1}.', { 0: usd(p.spent!), 1: usd(p.budget!) }) };
    case 'budget_projected_over': return { title: t('{0} will exceed its budget', { 0: tName(String(p.department)) }), detail: t('Spent plus upcoming payments: {0} of {1}.', { 0: usd(p.projected!), 1: usd(p.budget!) }) };
    case 'loss_last_month': return { title: t('Loss in {0}', { 0: monthName(p.month!) }), detail: t('Costs exceeded revenue by {0}.', { 0: usd(p.loss!) }) };
    case 'revenue_drop': return { title: t('Revenue fell {0}% in {1}', { 0: p.dropPct, 1: monthName(p.month!) }), detail: t('{0} against an average of {1} over the 3 months before.', { 0: usd(p.revenue!), 1: usd(p.average!) }) };
    case 'expense_spike': return { title: t('Spending on {0} jumped in {1}', { 0: tName(String(p.category)), 1: monthName(p.month!) }), detail: t('{0} against an average of {1} over the 3 months before.', { 0: usd(p.spent!), 1: usd(p.average!) }) };
    case 'churn_up': return { title: t('Customer churn rose to {0}% in {1}', { 0: p.churnPct, 1: monthName(p.month!) }), detail: t('Customers lost: {0}. The average of the months before was {1}%.', { 0: p.lost, 1: p.average }) };
    case 'distribution_unpaid': return { title: t('Approved distributions not paid yet: {0}', { 0: p.count }), detail: t('Record the payout once the money is sent to partners.') };
    case 'shares_not_100': return { title: t('Partner shares add up to {0}%', { 0: p.total }), detail: t('The part not assigned to partners stays in the company when profit is distributed.') };
    default: return { title: a.code, detail: '' };
  }
}

const ICON = { critical: AlertOctagon, warning: AlertTriangle, info: Info };
const TONE = { critical: 'text-negative bg-negative-soft', warning: 'text-warning bg-warning-soft', info: 'text-info bg-info-soft' };
export const LEVEL_LABEL: Record<AlertLevel, string> = { critical: t('Critical'), warning: t('Warning'), info: t('Info') };

export function AlertList({ alerts }: { alerts: FinAlert[] }) {
  return (
    <ul className="divide-y divide-border">
      {alerts.map((a, i) => {
        const Icon = ICON[a.level];
        const { title, detail } = alertText(a);
        return (
          <li key={`${a.code}-${i}`}>
            <Link to={a.link} className="group flex items-start gap-3 px-5 py-3 hover:bg-surface-muted/60">
              <span className={`mt-0.5 rounded-full p-1.5 ${TONE[a.level]}`}><Icon className="size-3.5" /></span>
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-medium">{title}</div>
                {detail && <div className="text-[13px] text-ink-subtle">{detail}</div>}
              </div>
              <Badge tone={a.level === 'critical' ? 'negative' : a.level === 'warning' ? 'warning' : 'info'}>{LEVEL_LABEL[a.level]}</Badge>
              <ChevronRight className="mt-1 size-4 shrink-0 text-ink-faint group-hover:text-ink-subtle" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
