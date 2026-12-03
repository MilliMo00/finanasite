import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Alert, Badge, Card, CardHeader, KpiCard, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { BarList } from '@/components/charts/BarList';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { MonthlyBars } from '@/components/charts/MonthlyBars';
import { formatDate, formatMoney } from '@/lib/format';
import type { CostArea } from './api';
import { t, enumLabel, intlLocale, plural, count } from '@/lib/i18n';

const monthName = (m: string) => new Date(m.slice(0, 10) + 'T00:00:00').toLocaleDateString(intlLocale, { month: 'short', year: 'numeric' });

export function CostAreaKpis({ r, definition, extra }: { r: CostArea; definition: string; extra?: ReactNode }) {
  const b = r.monthBudget;
  return (
    <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard label={t('Spent in period')} explanation={t('{0} Only paid expenses count.', { 0: definition })} value={formatMoney(r.spent)}
        change={r.changePct === null ? null : { value: r.changePct, label: t('vs previous period'), goodWhen: 'down' }}
        footnote={r.changePct === null ? count(r.expenseCount, 'expense', 'expenses') : undefined} />
      <KpiCard label={t('Budget this month')} explanation={t('This month\'s budget for the department of the same name (set in Budgets) vs what it has spent.')}
        value={b?.budget != null ? formatMoney(b.budget) : <span className="text-base font-medium text-ink-faint">{t('Not set')}</span>}
        footnote={b?.budget != null ? <>{t('spent')} {formatMoney(b.actual)} · <span className={(b.remaining ?? 0) < 0 ? 'text-negative' : ''}>{(b.remaining ?? 0) < 0 ? t('over by') : t('left')}{' '}{formatMoney(Math.abs(b.remaining ?? 0))}</span></> : <Link to="/budgets" className="text-brand-700 hover:underline">{t('Set a budget')}</Link>} />
      <KpiCard label={t('Recurring per month')} explanation={t('Active recurring expenses in this area, converted to a monthly amount.')} value={formatMoney(r.recurringMonthlyUsd)}
        footnote={`${r.recurring.length} ${plural(r.recurring.length, { one: t('subscription'), few: t('subscriptions (few)'), many: t('subscriptions') })}`} />
      {extra ?? <KpiCard label={t('Due in next 60 days')} explanation={t('Expected recurring payments and open planned expenses in this area, not yet paid.')} value={formatMoney(r.upcomingUsd)}
        footnote={`${r.upcoming.length} ${plural(r.upcoming.length, { one: t('payment'), few: t('payments (few)'), many: t('payments') })}`} />}
    </div>
  );
}

export function CostAreaBreakdown({ r, title }: { r: CostArea; title: string }) {
  return (
    <>
      {!!r.recurringMissingRates.length && <div className="mb-4"><Alert tone="warning">{t('No exchange rate for')} {r.recurringMissingRates.join(', ')} {t('— those subscriptions are left out of monthly totals.')}</Alert></div>}
      <div className="mb-5 grid gap-5 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <ChartFrame title={t('{0} spend per month', { 0: title })} tip={t('Paid expenses in this area for the last 12 months. The last bar is the current month so far.')}
            table={{ columns: [{ key: 'month', label: t('Month'), format: (v) => monthName(String(v)) }, { key: 'value', label: t('Spent'), numeric: true, format: (v) => formatMoney(v as number) }], rows: r.monthly }}
            empty={r.monthly.every((m) => m.value === 0) ? t("No spending recorded in the last 12 months.") : undefined}>
            <MonthlyBars data={r.monthly} />
          </ChartFrame>
        </div>
        <Card>
          <CardHeader title={t('By category')} tip={t('Spending in the selected period by subcategory (or category).')} />
          {r.byCategory.length ? <BarList items={r.byCategory} max={7} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('Nothing spent in this period.')}</p>}
        </Card>
      </div>
    </>
  );
}

export function VendorsAndUpcoming({ r, vendorTitle = t("By vendor") }: { r: CostArea; vendorTitle?: string }) {
  return (
    <div className="mb-5 grid gap-5 xl:grid-cols-3">
      <Card>
        <CardHeader title={vendorTitle} tip={t('Who the money went to in the selected period.')} />
        {r.byVendor.length ? <BarList items={r.byVendor} max={7} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('Nothing spent in this period.')}</p>}
      </Card>
      <Card className="xl:col-span-2">
        <CardHeader title={t('Recurring & upcoming')} tip={t('Active subscriptions in this area and payments due in the next 60 days. Nothing here counts as spent until it is paid.')} />
        {!r.recurring.length && !r.upcoming.length ? <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('No recurring or planned payments in this area.')}</p> : (
          <div className="max-h-80 overflow-y-auto">
            <Table>
              <THead><tr><Th>{t('Name')}</Th><Th>{t('Type')}</Th><Th>{t('Date')}</Th><Th numeric>{t('Amount')}</Th></tr></THead>
              <TBody>
                {r.recurring.map((x) => (
                  <Tr key={`r-${x.id}`}>
                    <Td><div className="font-medium">{x.name}</div>{x.vendor && <div className="text-xs text-ink-subtle">{x.vendor}</div>}</Td>
                    <Td><Badge>{enumLabel(x.billingInterval)}</Badge></Td>
                    <Td className="whitespace-nowrap text-ink-muted">{t('next')} {formatDate(x.nextPaymentOn)}</Td>
                    <Td numeric>{formatMoney(x.amount, x.currency)}</Td>
                  </Tr>
                ))}
                {r.upcoming.filter((u) => u.kind === 'planned').map((u) => (
                  <Tr key={`p-${u.id}`}>
                    <Td className="font-medium">{u.name}</Td>
                    <Td><Badge tone="brand">{t('Planned')}</Badge></Td>
                    <Td className={u.overdue ? 'whitespace-nowrap text-negative' : 'whitespace-nowrap text-ink-muted'}>{formatDate(u.dueOn)}{u.overdue && t('· overdue')}</Td>
                    <Td numeric>{formatMoney(u.amount, u.currency)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}
