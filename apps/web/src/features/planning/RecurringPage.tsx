import { useState } from 'react';
import { CalendarCheck, Plus, Repeat } from 'lucide-react';

import {
  Alert, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, KpiCard, PageHeader, Spinner, StatusBadge, Table, TBody, Td, Th, THead, Tr,
} from '@/components/ui';
import { BarList } from '@/components/charts/BarList';
import { api } from '@/lib/api';
import { formError, todayISO } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation } from '@/features/finance/api';
import { RowMenu } from '@/features/finance/RowMenu';
import { useNewParam } from '@/features/finance/useNewParam';
import { useOccurrences, useRecurring, type Recurring } from './api';
import { ConfirmPaymentDialog, type PayTarget } from './ConfirmPaymentDialog';
import { RecurringDialog } from './RecurringDialog';
import { t, enumLabel, tName, count } from '@/lib/i18n';

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const intervalLabel = (r: Recurring) => (r.billingInterval === 'custom' ? `Every ${r.customIntervalDays} days` : enumLabel(r.billingInterval));

export function RecurringPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const today = todayISO();
  const list = useRecurring();
  const upcoming = useOccurrences({ status: 'expected', to: addDays(today, 45) });

  const [editing, setEditing] = useState<Recurring | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<Recurring | null>(null);
  const [paying, setPaying] = useState<PayTarget | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/recurring/${id}`));
  const setStatus = useFinanceMutation(({ id, status }: { id: string; status: string }) => api.post(`/recurring/${id}/status`, { status }));
  const skip = useFinanceMutation((id: string) => api.post(`/recurring/occurrences/${id}/skip`));
  const openNew = () => { setEditing(null); setFormOpen(true); };
  useNewParam(openNew);

  const s = list.data?.summary;
  const missing = s?.missingRates.length ? s.missingRates : null;

  return (
    <>
      <PageHeader
        title={t('Recurring Expenses')}
        description={t('Subscriptions and regular bills. Expected payments appear ahead of time; they count as spent only when you mark them as paid.')}
        actions={canWrite && <Button onClick={openNew}><Plus className="size-4" />{t('Add recurring expense')}</Button>}
      />
      {missing && <div className="mb-4"><Alert tone="warning">{t('No exchange rate for')} {missing.join(', ')} {t('— those items are left out of USD totals. Add a rate in Settings → Reference data.')}</Alert></div>}
      {setStatus.error && <div className="mb-4"><Alert>{formError(setStatus.error)}</Alert></div>}

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Monthly fixed costs')} explanation={t('All active recurring expenses converted to a monthly amount (e.g. an annual bill ÷ 12), in USD.')} value={formatMoney(s?.monthlyUsd ?? 0)} footnote={s && t('{0} active', { 0: s.activeCount })} />
        <KpiCard label={t('Annual fixed costs')} explanation={t('The monthly amount × 12: what active recurring expenses cost per year.')} value={formatMoney(s?.annualUsd ?? 0)} />
        <KpiCard label={t('Due in next 30 days')} explanation={t('Expected recurring payments due in the next 30 days that are not yet marked as paid.')} value={formatMoney(s?.upcoming30Usd ?? 0)} footnote={s && count(s.upcoming30Count, 'payment', 'payments')} />
        <KpiCard label={t('Overdue')} explanation={t('Expected payments whose due date has passed but that you haven\'t marked as paid or skipped.')}
          value={String((upcoming.data ?? []).filter((o) => o.dueOn < today).length)} />
      </div>

      <div className="mb-5 grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title={t('Expected payments')} tip={t('Generated from your recurring expenses for the next 90 days. Mark each one as paid when the money leaves, or skip it if it was not charged.')} description={t('Overdue and next 45 days')} />
          {upcoming.isPending ? <div className="flex justify-center p-8"><Spinner /></div> : !upcoming.data?.length ? (
            <EmptyState icon={<CalendarCheck className="size-6" />} title={t('Nothing expected')} description={t('No recurring payments are due in the next 45 days.')} />
          ) : (
            <div className="max-h-[420px] overflow-y-auto">
              <Table>
                <THead><tr><Th>{t('Due')}</Th><Th>{t('Expense')}</Th><Th numeric>{t('Amount')}</Th><Th className="w-44" /></tr></THead>
                <TBody>
                  {upcoming.data.map((o) => {
                    const overdue = o.dueOn < today;
                    return (
                      <Tr key={o.id}>
                        <Td className="whitespace-nowrap">
                          <span className={overdue ? 'font-medium text-negative' : 'text-ink-muted'}>{formatDate(o.dueOn)}</span>
                          {overdue && <Badge tone="negative" className="ml-2">{t('Overdue')}</Badge>}
                          {o.dueOn === today && <Badge tone="warning" className="ml-2">{t('Today')}</Badge>}
                        </Td>
                        <Td className="font-medium">{o.name}</Td>
                        <Td numeric>{formatMoney(o.amount, o.currency)}</Td>
                        <Td className="text-right">
                          {canWrite && (
                            <div className="flex justify-end gap-1">
                              <Button size="sm" variant="secondary" onClick={() => setPaying({ url: `/recurring/occurrences/${o.id}/pay`, name: o.name, dueOn: o.dueOn, amount: o.amount, currency: o.currency })}>{t('Mark paid')}</Button>
                              <Button size="sm" variant="ghost" loading={skip.isPending && skip.variables === o.id} onClick={() => skip.mutate(o.id)} title={t('This payment was not charged')}>{t('Skip')}</Button>
                            </div>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title={t('Fixed costs by department')} tip={t('Monthly equivalent of active recurring expenses, per department.')} />
          {s?.byDepartment.length ? <BarList items={s.byDepartment} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('No active recurring expenses yet.')}</p>}
        </Card>
      </div>

      <Card>
        <CardHeader title={t('All recurring expenses')} />
        {list.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !list.data?.items.length ? (
          <EmptyState icon={<Repeat className="size-6" />} title={t('No recurring expenses yet')}
            description={t('Add subscriptions, hosting, rent, salaries paid on a schedule… The app lists each upcoming payment so nothing is forgotten.')}
            action={canWrite && <Button onClick={openNew}><Plus className="size-4" />{t('Add recurring expense')}</Button>} />
        ) : (
          <Table>
            <THead>
              <tr><Th>{t('Name')}</Th><Th>{t('Interval')}</Th><Th>{t('Next payment')}</Th><Th>{t('Department')}</Th><Th>{t('Status')}</Th><Th numeric>{t('Amount')}</Th><Th numeric>{t('Per month (USD)')}</Th><Th className="w-10" /></tr>
            </THead>
            <TBody>
              {list.data.items.map((r) => (
                <Tr key={r.id} className={r.status === 'active' ? '' : 'opacity-70'}>
                  <Td>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs text-ink-subtle">{[r.vendorName, tName(r.categoryName)].filter(Boolean).join(' · ') || '—'}</div>
                  </Td>
                  <Td className="text-ink-muted">{intervalLabel(r)}</Td>
                  <Td className="whitespace-nowrap text-ink-muted">
                    {r.status === 'active' ? formatDate(r.nextPaymentOn) : '—'}
                    {r.endOn && <div className="text-xs text-ink-subtle">{t('ends')} {formatDate(r.endOn)}</div>}
                  </Td>
                  <Td className="text-ink-muted">{tName(r.departmentName) ?? '—'}</Td>
                  <Td><StatusBadge status={r.status} /></Td>
                  <Td numeric>{formatMoney(r.amount, r.currency)}</Td>
                  <Td numeric className="font-medium">{r.monthlyUsd === null ? <span className="text-xs font-normal text-ink-faint">{t('No rate')}</span> : formatMoney(r.monthlyUsd)}</Td>
                  <Td>
                    {canWrite && (
                      <RowMenu items={[
                        { label: t('Edit'), onSelect: () => { setEditing(r); setFormOpen(true); } },
                        { label: t('Pause'), hidden: r.status !== 'active', onSelect: () => setStatus.mutate({ id: r.id, status: 'paused' }) },
                        { label: t('Resume'), hidden: r.status === 'active', onSelect: () => setStatus.mutate({ id: r.id, status: 'active' }) },
                        { label: t('Cancel subscription'), hidden: r.status === 'cancelled', onSelect: () => setStatus.mutate({ id: r.id, status: 'cancelled' }) },
                        { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(r); } },
                      ]} />
                    )}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <RecurringDialog open={formOpen} onOpenChange={setFormOpen} item={editing} />
      <ConfirmPaymentDialog target={paying} onOpenChange={(o) => !o && setPaying(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t('Delete recurring expense?')}
        description={t('Future expected payments are removed. Payments already confirmed stay as expenses. The record stays in the audit history.')}
        loading={del.isPending}
        error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}
