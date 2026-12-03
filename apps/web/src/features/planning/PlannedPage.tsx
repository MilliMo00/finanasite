import { useState } from 'react';
import { CalendarClock, Plus } from 'lucide-react';
import { PLANNED_EXPENSE_STATUSES } from '@metra/shared';
import {
  Alert, Badge, Button, Card, ConfirmDialog, EmptyState, KpiCard, PageHeader, Select, Spinner, StatusBadge, TabPanel, Table, Tabs, TBody, Td, Th, THead, Tr,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formError } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation } from '@/features/finance/api';
import { RowMenu } from '@/features/finance/RowMenu';
import { useNewParam } from '@/features/finance/useNewParam';
import { usePlanned, type Planned } from './api';
import { ConfirmPaymentDialog, type PayTarget } from './ConfirmPaymentDialog';
import { ExpenseCalendar } from './ExpenseCalendar';
import { PlannedDialog } from './PlannedDialog';
import { t, enumLabel, tName } from '@/lib/i18n';

const OPEN = ['planned', 'approved', 'due'];

export function PlannedPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const [tab, setTab] = useState('list');
  const [status, setStatus] = useState('open');
  const list = usePlanned({ status: status || undefined });

  const [editing, setEditing] = useState<Planned | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [defaultDueOn, setDefaultDueOn] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<Planned | null>(null);
  const [paying, setPaying] = useState<PayTarget | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/planned/${id}`));
  const changeStatus = useFinanceMutation(({ id, status }: { id: string; status: string }) => api.post(`/planned/${id}/status`, { status }));
  const openNew = (dueOn?: string) => { setEditing(null); setDefaultDueOn(dueOn); setFormOpen(true); };
  useNewParam(() => openNew());

  const s = list.data?.summary;

  return (
    <>
      <PageHeader
        title={t('Planned Expenses')}
        description={t('Costs you expect in the future. They never reduce actual profit — only once you mark them as paid do they become a real expense.')}
        actions={canWrite && <Button onClick={() => openNew()}><Plus className="size-4" />{t('Add planned expense')}</Button>}
      />
      {!!s?.missingRates.length && <div className="mb-4"><Alert tone="warning">{t('No exchange rate for')} {s.missingRates.join(', ')} {t('— those items are left out of USD totals.')}</Alert></div>}
      {changeStatus.error && <div className="mb-4"><Alert>{formError(changeStatus.error)}</Alert></div>}

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Open total')} explanation={t('Everything planned, approved or due and not yet paid (USD). Shown in the filter \'Open\'.')} value={formatMoney(s?.openUsd ?? 0)} footnote={status !== 'open' ? t('for the current filter') : undefined} />
        <KpiCard label={t('Next 30 days')} explanation={t('Open planned expenses due within the next 30 days.')} value={formatMoney(s?.next30Usd ?? 0)} />
        <KpiCard label={t('Next 90 days')} explanation={t('Open planned expenses due within the next 90 days.')} value={formatMoney(s?.next90Usd ?? 0)} />
        <KpiCard label={t('Overdue')} explanation={t('Open planned expenses whose due date has passed. Mark them as paid, move the date, or cancel them.')} value={String(s?.overdueCount ?? 0)} />
      </div>

      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'list', label: t('List') }, { value: 'calendar', label: t('Payment calendar') }]}>
        <TabPanel value="list">
          <Card>
            <div className="flex items-center gap-2 border-b border-border p-4">
              <Select className="w-44" aria-label={t('Status')} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="open">{t('Open')}</option>
                <option value="overdue">{t('Overdue')}</option>
                <option value="">{t('All statuses')}</option>
                {PLANNED_EXPENSE_STATUSES.map((x) => <option key={x} value={x}>{enumLabel(x)}</option>)}
              </Select>
            </div>
            {list.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !list.data?.items.length ? (
              <EmptyState icon={<CalendarClock className="size-6" />} title={status === 'open' ? t('No open planned expenses') : t('Nothing matches this filter')}
                description={t('Plan purchases, contracts or one-off costs ahead of time to see them in the calendar, budgets and forecast.')}
                action={canWrite && <Button onClick={() => openNew()}><Plus className="size-4" />{t('Add planned expense')}</Button>} />
            ) : (
              <Table>
                <THead><tr><Th>{t('Due')}</Th><Th>{t('Description')}</Th><Th>{t('Category')}</Th><Th>{t('Department')}</Th><Th>{t('Status')}</Th><Th numeric>{t('Amount')}</Th><Th numeric>{t('USD')}</Th><Th className="w-32" /></tr></THead>
                <TBody>
                  {list.data.items.map((p) => {
                    const open = OPEN.includes(p.status);
                    return (
                      <Tr key={p.id} className={open ? '' : 'opacity-70'}>
                        <Td className="whitespace-nowrap">
                          <span className={p.overdue ? 'font-medium text-negative' : 'text-ink-muted'}>{formatDate(p.dueOn)}</span>
                          {p.overdue && <Badge tone="negative" className="ml-2">{t('Overdue')}</Badge>}
                        </Td>
                        <Td>
                          <div className="font-medium">{p.description}</div>
                          {p.vendorName && <div className="text-xs text-ink-subtle">{p.vendorName}</div>}
                        </Td>
                        <Td className="text-ink-muted">{tName(p.categoryName) ?? '—'}</Td>
                        <Td className="text-ink-muted">{tName(p.departmentName) ?? '—'}</Td>
                        <Td><StatusBadge status={p.status} /></Td>
                        <Td numeric>{formatMoney(p.amount, p.currency)}</Td>
                        <Td numeric className="font-medium">{p.amountUsd === null ? <span className="text-xs font-normal text-ink-faint">{t('No rate')}</span> : formatMoney(p.amountUsd)}</Td>
                        <Td>
                          {canWrite && (
                            <div className="flex items-center justify-end gap-1">
                              {open && <Button size="sm" variant="secondary" onClick={() => setPaying({ url: `/planned/${p.id}/pay`, name: p.description, dueOn: p.dueOn, amount: p.amount, currency: p.currency })}>{t('Mark paid')}</Button>}
                              <RowMenu items={[
                                { label: t('Edit'), hidden: p.status === 'paid', onSelect: () => { setEditing(p); setFormOpen(true); } },
                                { label: t('Approve'), hidden: p.status !== 'planned', onSelect: () => changeStatus.mutate({ id: p.id, status: 'approved' }) },
                                { label: t('Mark as due'), hidden: !['planned', 'approved'].includes(p.status), onSelect: () => changeStatus.mutate({ id: p.id, status: 'due' }) },
                                { label: t('Cancel'), hidden: !open, onSelect: () => changeStatus.mutate({ id: p.id, status: 'cancelled' }) },
                                { label: t('Reopen'), hidden: p.status !== 'cancelled', onSelect: () => changeStatus.mutate({ id: p.id, status: 'planned' }) },
                                { label: t('Delete'), danger: true, hidden: p.status === 'paid', onSelect: () => { del.reset(); setDeleting(p); } },
                              ]} />
                            </div>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </TBody>
              </Table>
            )}
          </Card>
        </TabPanel>
        <TabPanel value="calendar">
          <ExpenseCalendar onDayClick={canWrite ? (d) => openNew(d) : undefined} />
          <p className="mt-2 text-xs text-ink-subtle">{t('Click a future day to plan an expense on it. Recurring bills come from Recurring Expenses.')}</p>
        </TabPanel>
      </Tabs>

      <PlannedDialog open={formOpen} onOpenChange={setFormOpen} item={editing} defaultDueOn={defaultDueOn} />
      <ConfirmPaymentDialog target={paying} onOpenChange={(o) => !o && setPaying(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t('Delete planned expense?')}
        description={t('It is removed from the calendar, budgets and forecast. It stays in the audit history.')}
        loading={del.isPending}
        error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}
