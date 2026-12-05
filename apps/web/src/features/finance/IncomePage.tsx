import { useState } from 'react';
import { Plus, Search, TrendingUp, Upload } from 'lucide-react';
import { PAYMENT_STATUSES } from '@metra/shared';
import {
  Button, Card, ConfirmDialog, EmptyState, Input, KpiCard, PageHeader, Pagination, PeriodFilter, periodRange, Select,
  SourceBadge, Spinner, StatusBadge, Table, TBody, Td, Th, THead, Tr, type PeriodValue,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formError } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { ImportDialog } from '@/features/imports/ImportDialog';
import { useFinanceMutation, useIncomeList, useReference, type Payment } from './api';
import { PaymentDialog, RefundDialog } from './PaymentDialog';
import { RowMenu } from './RowMenu';
import { useNewParam } from './useNewParam';
import { t, enumLabel, tName } from '@/lib/i18n';

export function IncomePage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const { data: ref_ } = useReference();
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const [status, setStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const params = { ...periodRange(period), status, categoryId, q: q.trim() || undefined, page, pageSize: 50 };
  const list = useIncomeList(params);

  const [editing, setEditing] = useState<Payment | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [refundFor, setRefundFor] = useState<{ payment: Payment | null; refund?: Payment | null } | null>(null);
  const [deleting, setDeleting] = useState<Payment | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const del = useFinanceMutation((id: string) => api.delete(`/income/${id}`));

  useNewParam(() => { setEditing(null); setFormOpen(true); });
  const openEdit = async (p: Payment) => {
    if (p.kind === 'refund') {
      const original = await api.get<Payment>(`/income/${p.refundOfPaymentId}`);
      setRefundFor({ payment: original, refund: p });
    } else { setEditing(p); setFormOpen(true); }
  };

  const tt = list.data?.totals;
  return (
    <>
      <PageHeader
        title={t('Income')}
        description={t('Every payment received from customers. Refunds are listed as separate rows so history is never rewritten.')}
        actions={canWrite && (
          <>
            <Button variant="secondary" onClick={() => setImportOpen(true)}><Upload className="size-4" />{t('Import CSV')}</Button>
            <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="size-4" />{t('Add income')}</Button>
          </>
        )}
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <KpiCard label={t('Revenue')} explanation={t('Completed payments minus refunds in the selected period, in USD.')} value={formatMoney(tt?.revenueUsd ?? 0)} />
        <KpiCard label={t('Payment fees')} explanation={t('Processing and provider fees on these payments. They are counted as costs, not deducted from revenue.')} value={formatMoney(tt?.feesUsd ?? 0)} />
        <KpiCard label={t('Pending')} explanation={t('Payments not yet completed. Not counted as revenue until they are marked completed.')} value={formatMoney(tt?.pendingUsd ?? 0)} />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 xl:flex-row xl:items-center">
          <PeriodFilter value={period} onChange={(v) => { setPeriod(v); setPage(1); }} />
          <div className="flex flex-1 flex-wrap gap-2 xl:justify-end">
            <div className="relative min-w-48 flex-1 xl:max-w-64">
              <Search className="absolute left-2.5 top-2.5 size-4 text-ink-faint" />
              <Input className="pl-8" placeholder={t('Search customer, product, reference…')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
            </div>
            <Select className="w-40" aria-label={t('Status')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">{t('All statuses')}</option>
              {PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}
              <option value="refund">{t('Refund rows')}</option>
            </Select>
            <Select className="w-44" aria-label={t('Category')} value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }}>
              <option value="">{t('All categories')}</option>
              {(ref_?.categories ?? []).filter((c) => c.kind === 'income').map((c) => <option key={c.id} value={c.id}>{tName(c.name)}</option>)}
            </Select>
          </div>
        </div>

        {list.isPending ? (
          <div className="flex justify-center p-10"><Spinner /></div>
        ) : !list.data?.items.length ? (
          <EmptyState icon={<TrendingUp className="size-6" />} title={t('No income in this period')}
            description={t('Add payments manually, or import them from a CSV export.')}
            action={canWrite && <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="size-4" />{t('Add income')}</Button>} />
        ) : (
          <>
            <Table>
              <THead>
                <tr><Th>{t('Date')}</Th><Th>{t('Customer / description')}</Th><Th>{t('Product')}</Th><Th>{t('Status')}</Th><Th numeric>{t('Amount')}</Th><Th numeric>{t('USD')}</Th><Th className="w-10" /></tr>
              </THead>
              <TBody>
                {list.data.items.map((p) => {
                  const refund = p.kind === 'refund';
                  return (
                    <Tr key={p.id}>
                      <Td className="whitespace-nowrap text-ink-muted">{formatDate(p.occurredOn)}</Td>
                      <Td>
                        <div className="font-medium">{p.customerName ?? (refund ? t('Refund') : p.description ?? '—')}</div>
                        <div className="flex items-center gap-1.5 text-xs text-ink-subtle">
                          {p.customerName && p.description && <span className="max-w-72 truncate">{p.description}</span>}
                          {tName(p.categoryName) && <span>· {tName(p.categoryName)}</span>}
                          <SourceBadge source={p.source} />
                        </div>
                      </Td>
                      <Td className="text-ink-muted">{p.productName ?? '—'}</Td>
                      <Td>{refund ? <StatusBadge status="refunded" label={t('Refund')} /> : <StatusBadge status={p.status} />}</Td>
                      <Td numeric className={refund ? 'text-negative' : ''}>
                        {refund && '−'}{formatMoney(p.amount, p.currency)}
                      </Td>
                      <Td numeric className={refund ? 'text-negative' : 'font-medium'}>
                        {refund && '−'}{formatMoney(p.amountUsd)}
                        {Number(p.feeUsd) > 0 && <div className="text-xs font-normal text-ink-subtle">{t('fee')} {formatMoney(p.feeUsd)}</div>}
                      </Td>
                      <Td>
                        {canWrite && (
                          <RowMenu items={[
                            { label: t('Edit'), onSelect: () => openEdit(p) },
                            { label: t('Record refund'), onSelect: () => setRefundFor({ payment: p }), hidden: refund || !['completed', 'partially_refunded'].includes(p.status) },
                            { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(p); } },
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

      <PaymentDialog open={formOpen} onOpenChange={setFormOpen} payment={editing} />
      <RefundDialog open={!!refundFor} onOpenChange={(o) => !o && setRefundFor(null)} payment={refundFor?.payment ?? null} refund={refundFor?.refund} />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} entity="income" />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting?.kind === 'refund' ? t('Delete refund?') : t('Delete income?')}
        description={t('The record is removed from all totals. It stays in the audit history.')}
        loading={del.isPending}
        error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}
