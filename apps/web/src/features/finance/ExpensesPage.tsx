import { useState } from 'react';
import { Paperclip, Plus, Receipt, Search, Upload } from 'lucide-react';
import { EXPENSE_STATUSES } from '@metra/shared';
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, InfoTip, Input, KpiCard, PageHeader, Pagination, PeriodFilter, periodRange, Select,
  SourceBadge, Spinner, StatusBadge, Table, TBody, Td, Th, THead, Tr, type PeriodValue,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formError } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { ImportDialog } from '@/features/imports/ImportDialog';
import { useExpenseList, useFinanceMutation, useReference, type Expense } from './api';
import { ExpenseDialog } from './ExpenseDialog';
import { RowMenu } from './RowMenu';
import { useNewParam } from './useNewParam';
import { t, enumLabel, tName } from '@/lib/i18n';

export function ExpensesPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const { data: ref_ } = useReference();
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const [status, setStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useExpenseList({ ...periodRange(period), status, categoryId, departmentId, q: q.trim() || undefined, page, pageSize: 50 });

  const [editing, setEditing] = useState<Expense | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const del = useFinanceMutation((id: string) => api.delete(`/expenses/${id}`));
  useNewParam(() => { setEditing(null); setFormOpen(true); });

  const topCats = (ref_?.categories ?? []).filter((c) => c.kind === 'expense' && !c.parentId && (!c.isArchived || c.id === categoryId));
  const reset = (fn: () => void) => { fn(); setPage(1); };

  return (
    <>
      <PageHeader
        title={t('Expenses')}
        description={t('Every payment the business has made, by category, department and vendor.')}
        actions={canWrite && (
          <>
            <Button variant="secondary" onClick={() => setImportOpen(true)}><Upload className="size-4" />{t('Import CSV')}</Button>
            <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="size-4" />{t('Add expense')}</Button>
          </>
        )}
      />
      <div className="mb-5 grid gap-4 sm:grid-cols-2">
        <KpiCard label={t('Paid')} explanation={t('Expenses marked as paid in the selected period (vendor refunds subtracted), in USD. This is what reduces profit.')} value={formatMoney(list.data?.totals.paidUsd ?? 0)} />
        <KpiCard label={t('Pending')} explanation={t('Recorded but not yet paid. Not counted in profit until marked as paid.')} value={formatMoney(list.data?.totals.pendingUsd ?? 0)} />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 xl:flex-row xl:items-center">
          <PeriodFilter value={period} onChange={(v) => reset(() => setPeriod(v))} />
          <div className="flex flex-1 flex-wrap gap-2 xl:justify-end">
            <div className="relative min-w-48 flex-1 xl:max-w-60">
              <Search className="absolute left-2.5 top-2.5 size-4 text-ink-faint" />
              <Input className="pl-8" placeholder={t('Search description, vendor…')} value={q} onChange={(e) => reset(() => setQ(e.target.value))} />
            </div>
            <Select className="w-36" aria-label={t('Status')} value={status} onChange={(e) => reset(() => setStatus(e.target.value))}>
              <option value="">{t('All statuses')}</option>
              {EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}
            </Select>
            <Select className="w-40" aria-label={t('Category')} value={categoryId} onChange={(e) => reset(() => setCategoryId(e.target.value))}>
              <option value="">{t('All categories')}</option>
              {topCats.map((c) => <option key={c.id} value={c.id}>{tName(c.name)}</option>)}
            </Select>
            <Select className="w-44" aria-label={t('Department')} value={departmentId} onChange={(e) => reset(() => setDepartmentId(e.target.value))}>
              <option value="">{t('All departments')}</option>
              {(ref_?.departments ?? []).filter((d) => !d.isArchived || d.id === departmentId).map((d) => <option key={d.id} value={d.id}>{tName(d.name)}</option>)}
            </Select>
          </div>
        </div>

        {list.isPending ? (
          <div className="flex justify-center p-10"><Spinner /></div>
        ) : !list.data?.items.length ? (
          <EmptyState icon={<Receipt className="size-6" />} title={t('No expenses in this period')}
            description={t('Add expenses manually, or import a bank or card statement as CSV.')}
            action={canWrite && <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="size-4" />{t('Add expense')}</Button>} />
        ) : (
          <>
            <Table>
              <THead>
                <tr><Th>{t('Date')}</Th><Th>{t('Description')}</Th><Th>{t('Category')}</Th><Th>{t('Department')}</Th><Th><span className="inline-flex items-center gap-1">{t('Status')}<InfoTip>{t('Paid: the money has left, the expense counts in profit. Pending: not paid yet (for example a bill to pay later), it does not count in profit until you mark it paid. Void: cancelled, ignored everywhere. Almost every expense is simply Paid.')}</InfoTip></span></Th><Th numeric>{t('Amount')}</Th><Th numeric>{t('USD')}</Th><Th className="w-10" /></tr>
              </THead>
              <TBody>
                {list.data.items.map((e) => {
                  const refund = e.kind === 'refund';
                  return (
                    <Tr key={e.id}>
                      <Td className="whitespace-nowrap text-ink-muted">{formatDate(e.occurredOn)}</Td>
                      <Td>
                        <div className="flex items-center gap-1.5 font-medium">
                          {e.description}
                          {e.receiptAttachmentId && (
                            <a href={`/api/attachments/${e.receiptAttachmentId}`} target="_blank" rel="noreferrer" title={t('View receipt')} className="text-ink-faint hover:text-brand-700">
                              <Paperclip className="size-3.5" />
                            </a>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-ink-subtle">
                          {e.vendorName && <span>{e.vendorName}</span>}
                          {refund && <Badge tone="positive">{t('Vendor refund')}</Badge>}
                          <SourceBadge source={e.source} />
                        </div>
                      </Td>
                      <Td className="text-ink-muted">
                        {tName(e.categoryName) ?? <span className="text-ink-faint">{t('Uncategorized')}</span>}
                        {tName(e.subcategoryName) && <div className="text-xs text-ink-subtle">{tName(e.subcategoryName)}</div>}
                      </Td>
                      <Td className="text-ink-muted">{tName(e.departmentName) ?? '—'}</Td>
                      <Td><StatusBadge status={e.status} /></Td>
                      <Td numeric className={refund ? 'text-positive' : ''}>{refund && '−'}{formatMoney(e.amount, e.currency)}</Td>
                      <Td numeric className="font-medium">{refund && '−'}{formatMoney(e.amountUsd)}</Td>
                      <Td>
                        {canWrite && (
                          <RowMenu items={[
                            { label: t('Edit'), onSelect: () => { setEditing(e); setFormOpen(true); } },
                            { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(e); } },
                          ]} />
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={50} total={list.data.total} onPage={setPage} />
          </>
        )}
      </Card>

      <ExpenseDialog open={formOpen} onOpenChange={setFormOpen} expense={editing} />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} entity="expenses" />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t('Delete expense?')}
        description={t('The expense is removed from all totals. It stays in the audit history.')}
        loading={del.isPending}
        error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}
