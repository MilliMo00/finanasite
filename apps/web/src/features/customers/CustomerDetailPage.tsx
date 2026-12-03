import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';

import {
  Alert, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, KpiCard, PageLoader, StatusBadge, Table, TBody, Td, Th, THead, Tr,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formError } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation } from '@/features/finance/api';
import { RowMenu } from '@/features/finance/RowMenu';
import { useCustomer, type Subscription } from './api';
import { CustomerDialog } from './CustomerDialog';
import { EndSubscriptionDialog, SubscriptionDialog } from './SubscriptionDialog';
import { t, enumLabel, plural } from '@/lib/i18n';

const intervalLabel = (s: Subscription) => (s.billingInterval === 'custom' ? `every ${s.customIntervalDays} days` : enumLabel(s.billingInterval).toLowerCase());

export function CustomerDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const q = useCustomer(id);
  const [editOpen, setEditOpen] = useState(false);
  const [subOpen, setSubOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [ending, setEnding] = useState<Subscription | null>(null);
  const [deletingSub, setDeletingSub] = useState<Subscription | null>(null);
  const [deleting, setDeleting] = useState(false);
  const resume = useFinanceMutation((sid: string) => api.post(`/subscriptions/${sid}/resume`));
  const delSub = useFinanceMutation((sid: string) => api.delete(`/subscriptions/${sid}`));
  const del = useFinanceMutation(() => api.delete(`/customers/${id}`));

  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{t('Customer not found.')}</Alert>;
  const { customer: c, subscriptions, payments, stats } = q.data;

  return (
    <>
      <Link to="/customers" className="mb-3 inline-flex items-center gap-1 text-[13px] text-ink-subtle hover:text-ink"><ArrowLeft className="size-3.5" />{t('Customers')}</Link>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight">{c.name}</h1>
            <StatusBadge status={c.status} />
          </div>
          <p className="mt-1 text-[13.5px] text-ink-subtle">{[c.email, c.company, c.acquisitionSource && `via ${c.acquisitionSource}`, c.campaignName].filter(Boolean).join(' · ') || t('No contact details')}</p>
        </div>
        {canWrite && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setEditOpen(true)}><Pencil className="size-4" />{t('Edit')}</Button>
            <Button variant="ghost" className="text-negative" onClick={() => { del.reset(); setDeleting(true); }}>{t('Delete')}</Button>
          </div>
        )}
      </div>
      {resume.error && <div className="mb-4"><Alert>{formError(resume.error)}</Alert></div>}

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Lifetime revenue')} explanation={t('Everything this customer has paid (completed payments) minus refunds, in USD.')} value={formatMoney(stats.lifetimeRevenueUsd)}
          footnote={`${stats.paymentsCount} ${plural(stats.paymentsCount, { one: t('payment'), few: t('payments (few)'), many: t('payments') })}`} />
        <KpiCard label={t('MRR')} explanation={t('Monthly value of this customer\'s subscriptions that count today.')} value={stats.mrrUsd === null ? '—' : formatMoney(stats.mrrUsd)}
          insufficientData={stats.mrrUsd === null} />
        <KpiCard label={t('Customer since')} explanation={t('First paid subscription day, or the first payment if they have no subscription.')} value={<span className="text-xl">{formatDate(stats.customerSince)}</span>} />
        <KpiCard label={t('Last payment')} explanation={t('Date of the most recent completed payment.')} value={<span className="text-xl">{formatDate(stats.lastPaymentOn)}</span>} />
      </div>

      <Card className="mb-5">
        <CardHeader title={t('Subscriptions')} tip={t('Only subscriptions counting today add to MRR. Ending one keeps its history for churn analytics.')}
          actions={canWrite && <Button size="sm" onClick={() => { setEditingSub(null); setSubOpen(true); }}><Plus className="size-4" />{t('Add subscription')}</Button>} />
        {!subscriptions.length ? (
          <EmptyState title={t('No subscriptions')} description={t('Add the plan this customer pays for to include them in MRR, churn and LTV.')} />
        ) : (
          <Table>
            <THead><tr><Th>{t('Product')}</Th><Th>{t('Status')}</Th><Th>{t('Price')}</Th><Th>{t('Period')}</Th><Th numeric>{t('MRR (USD)')}</Th><Th className="w-10" /></tr></THead>
            <TBody>
              {subscriptions.map((s) => {
                const ended = ['cancelled', 'expired', 'paused'].includes(s.status);
                return (
                  <Tr key={s.id}>
                    <Td className="font-medium">{s.productName}</Td>
                    <Td>
                      <StatusBadge status={s.status} />
                      {s.paying && s.status !== 'active' && <Badge tone="positive" className="ml-1.5">{t('Counting')}</Badge>}
                    </Td>
                    <Td className="whitespace-nowrap">{formatMoney(s.amount, s.currency)} <span className="text-ink-subtle">/ {intervalLabel(s)}</span></Td>
                    <Td className="whitespace-nowrap text-ink-muted">
                      {formatDate(s.startedOn)} → {s.endsOn ? formatDate(s.endsOn) : 'ongoing'}
                      {s.trialEndsOn && <div className="text-xs text-ink-subtle">{t('trial until')} {formatDate(s.trialEndsOn)}</div>}
                    </Td>
                    <Td numeric className="font-medium">{s.paying ? (s.mrrUsd === null ? <span className="text-xs font-normal text-ink-faint">{t('No rate')}</span> : formatMoney(s.mrrUsd)) : <span className="text-ink-faint">—</span>}</Td>
                    <Td>
                      {canWrite && (
                        <RowMenu items={[
                          { label: t('Edit'), onSelect: () => { setEditingSub(s); setSubOpen(true); } },
                          { label: t('End subscription…'), hidden: ended, onSelect: () => setEnding(s) },
                          { label: s.status === 'paused' ? t('Resume') : t('Reactivate'), hidden: !ended, onSelect: () => resume.mutate(s.id) },
                          { label: t('Delete'), danger: true, onSelect: () => { delSub.reset(); setDeletingSub(s); } },
                        ]} />
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title={t('Payment history')} description={t('Latest 200 payments and refunds')} />
        {!payments.length ? <EmptyState title={t('No payments yet')} description={t('Payments recorded in Income with this customer appear here.')} /> : (
          <Table>
            <THead><tr><Th>{t('Date')}</Th><Th>{t('Description')}</Th><Th>{t('Product')}</Th><Th>{t('Status')}</Th><Th numeric>{t('Amount')}</Th><Th numeric>{t('USD')}</Th></tr></THead>
            <TBody>
              {payments.map((p) => {
                const refund = p.kind === 'refund';
                return (
                  <Tr key={p.id}>
                    <Td className="whitespace-nowrap text-ink-muted">{formatDate(p.occurredOn)}</Td>
                    <Td>{p.description ?? (refund ? t('Refund') : t('Payment'))}{refund && <Badge tone="negative" className="ml-2">{t('Refund')}</Badge>}</Td>
                    <Td className="text-ink-muted">{p.productName ?? '—'}</Td>
                    <Td><StatusBadge status={p.status} /></Td>
                    <Td numeric>{refund && '−'}{formatMoney(p.amount, p.currency)}</Td>
                    <Td numeric className="font-medium">{refund && '−'}{formatMoney(p.amountUsd)}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <CustomerDialog open={editOpen} onOpenChange={setEditOpen} customer={c} />
      <SubscriptionDialog open={subOpen} onOpenChange={setSubOpen} customerId={c.id} subscription={editingSub} />
      <EndSubscriptionDialog subscription={ending} onOpenChange={(o) => !o && setEnding(null)} />
      <ConfirmDialog open={!!deletingSub} onOpenChange={(o) => !o && setDeletingSub(null)} title={t('Delete subscription?')}
        description={t('Use this only for a subscription entered by mistake — it disappears from MRR history. To record a cancellation, use “End subscription” instead.')}
        loading={delSub.isPending} error={formError(delSub.error)} onConfirm={() => delSub.mutate(deletingSub!.id, { onSuccess: () => setDeletingSub(null) })} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={t('Delete customer?')}
        description={t('Their payments stay in Income. The customer stays in the audit history.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(undefined, { onSuccess: () => navigate('/customers') })} />
    </>
  );
}
