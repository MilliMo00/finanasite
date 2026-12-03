import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Plus, Search, Users } from 'lucide-react';
import { CUSTOMER_STATUSES } from '@metra/shared';
import {
  Button, Card, EmptyState, Input, KpiCard, PageHeader, Pagination, Select, Spinner, StatusBadge, Table, TBody, Td, Th, THead, Tr,
} from '@/components/ui';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useReference } from '@/features/finance/api';
import { useNewParam } from '@/features/finance/useNewParam';
import { useCustomers } from './api';
import { CustomerDialog } from './CustomerDialog';
import { t, enumLabel } from '@/lib/i18n';

export function CustomersPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const navigate = useNavigate();
  const { data: ref_ } = useReference();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [productId, setProductId] = useState('');
  const [sort, setSort] = useState('revenue');
  const [page, setPage] = useState(1);
  const list = useCustomers({ q: q.trim() || undefined, status, productId, sort, page, pageSize: 50 });
  const [formOpen, setFormOpen] = useState(false);
  useNewParam(() => setFormOpen(true));
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const counts = list.data?.counts;
  const all = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <>
      <PageHeader
        title={t('Customers')}
        description={t('Everyone who pays you: their subscriptions, payments and how much they have brought in. Status follows their subscriptions automatically.')}
        actions={canWrite && <Button onClick={() => setFormOpen(true)}><Plus className="size-4" />{t('Add customer')}</Button>}
      />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Paying now')} explanation={t('Customers with at least one subscription that counts toward MRR today (trials excluded).')} value={String((counts?.active ?? 0) + (counts?.past_due ?? 0))}
          footnote={counts && t('of {0} customers', { 0: all })} />
        <KpiCard label={t('In trial')} explanation={t('Customers whose subscription is still in its free trial.')} value={String(counts?.trial ?? 0)} />
        <KpiCard label={t('Churned')} explanation={t('Customers who used to pay and whose subscriptions have all ended.')} value={String(counts?.churned ?? 0)} />
        <KpiCard label={t('Avg. revenue per customer')} explanation={t('Lifetime revenue (payments − refunds) divided by customers who have paid at least once, for the current filter.')}
          value={formatMoney(list.data?.totals.avgRevenuePerPayingCustomer ?? 0)} insufficientData={list.data?.totals.avgRevenuePerPayingCustomer === null} />
      </div>

      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-4">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="absolute left-2.5 top-2.5 size-4 text-ink-faint" />
            <Input className="pl-8" placeholder={t('Search name, email, company…')} value={q} onChange={(e) => reset(() => setQ(e.target.value))} />
          </div>
          <Select className="w-40" aria-label={t('Status')} value={status} onChange={(e) => reset(() => setStatus(e.target.value))}>
            <option value="">{t('All statuses')}</option>
            {CUSTOMER_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)} {counts ? `(${counts[s] ?? 0})` : ''}</option>)}
          </Select>
          <Select className="w-48" aria-label={t('Product')} value={productId} onChange={(e) => reset(() => setProductId(e.target.value))}>
            <option value="">{t('All products')}</option>
            {(ref_?.products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Select className="w-56 sm:ml-auto" aria-label={t('Sort')} value={sort} onChange={(e) => reset(() => setSort(e.target.value))}>
            <option value="revenue">{t('Sort: lifetime revenue')}</option>
            <option value="mrr">{t('Sort: MRR')}</option>
            <option value="recent">{t('Sort: last payment')}</option>
            <option value="name">{t('Sort: name')}</option>
          </Select>
        </div>
        {list.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !list.data?.items.length ? (
          <EmptyState icon={<Users className="size-6" />} title={q || status || productId ? t('No customers match') : t('No customers yet')}
            description={t('Add customers here, or create them while recording a payment in Income.')}
            action={canWrite && !q && !status && <Button onClick={() => setFormOpen(true)}><Plus className="size-4" />{t('Add customer')}</Button>} />
        ) : (
          <>
            <Table>
              <THead>
                <tr><Th>{t('Customer')}</Th><Th>{t('Status')}</Th><Th>{t('Products')}</Th><Th numeric>{t('MRR')}</Th><Th numeric>{t('Lifetime revenue')}</Th><Th>{t('Last payment')}</Th></tr>
              </THead>
              <TBody>
                {list.data.items.map((cu) => (
                  <Tr key={cu.id} className="cursor-pointer" onClick={() => navigate(`/customers/${cu.id}`)}>
                    <Td>
                      <div className="font-medium text-ink">{cu.name}</div>
                      <div className="text-xs text-ink-subtle">{[cu.email, cu.company].filter(Boolean).join(' · ') || '—'}</div>
                    </Td>
                    <Td><StatusBadge status={cu.status} /></Td>
                    <Td className="text-ink-muted">{cu.products.join(', ') || '—'}</Td>
                    <Td numeric>{cu.mrrUsd === null ? <span className="text-xs text-ink-faint">{t('No rate')}</span> : cu.mrrUsd ? formatMoney(cu.mrrUsd) : '—'}</Td>
                    <Td numeric className="font-medium">{formatMoney(cu.lifetimeRevenueUsd)}</Td>
                    <Td className="whitespace-nowrap text-ink-muted">{formatDate(cu.lastPaymentOn)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={50} total={list.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <CustomerDialog open={formOpen} onOpenChange={setFormOpen} onSaved={(id) => navigate(`/customers/${id}`)} />
    </>
  );
}
