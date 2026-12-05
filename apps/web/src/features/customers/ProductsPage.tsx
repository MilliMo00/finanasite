import { useState } from 'react';
import { Boxes, Plus } from 'lucide-react';

import {
  Badge, Button, Card, ConfirmDialog, EmptyState, KpiCard, PageHeader, PeriodFilter, periodRange, Spinner, Table, TBody, Td, Th, THead, Tr, type PeriodValue,
} from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formError } from '@/lib/form';
import { formatMoney, formatPercent } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation } from '@/features/finance/api';
import { RowMenu } from '@/features/finance/RowMenu';
import { useProducts, type ProductRow } from './api';
import { ProductDialog } from './ProductDialog';
import { t, enumLabel } from '@/lib/i18n';

export function ProductsPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const list = useProducts(periodRange(period));
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<ProductRow | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/products/${id}`));
  const archive = useFinanceMutation((p: ProductRow) => api.put(`/products/${p.id}`, {
    name: p.name, description: p.description, pricingModel: p.pricingModel, defaultPrice: p.defaultPrice, currency: p.currency,
    billingInterval: p.billingInterval, status: p.status === 'active' ? 'archived' : 'active',
  }));
  const tt = list.data?.totals;

  return (
    <>
      <PageHeader title={t('Products')} description={t('Revenue, subscribers and profitability per product. Contribution = revenue − payment fees − costs linked to the product.')}
        actions={canWrite && <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="size-4" />{t('Add product')}</Button>} />
      <div className="mb-4"><PeriodFilter value={period} onChange={setPeriod} /></div>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <KpiCard label={t('Revenue')} explanation={t('Payments − refunds in the period, across all products (and payments without a product).')} value={formatMoney(tt?.revenue ?? 0)} />
        <KpiCard label={t('Contribution')} explanation={t('Revenue − payment fees − expenses linked to a product. Shared costs (team, office…) are not split between products.')} value={formatMoney(tt?.contribution ?? 0)} />
        <KpiCard label={t('MRR')} explanation={t('Today\'s MRR from all products\' subscriptions.')} value={formatMoney(tt?.mrrUsd ?? 0)} />
      </div>
      <Card>
        {list.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !list.data?.items.length ? (
          <EmptyState icon={<Boxes className="size-6" />} title={t('No products')} action={canWrite && <Button onClick={() => setFormOpen(true)}><Plus className="size-4" />{t('Add product')}</Button>} />
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>{t('Product')}</Th><Th numeric>{t('Subscribers')}</Th><Th numeric>{t('MRR')}</Th><Th numeric>{t('Revenue')}</Th><Th numeric>{t('Fees')}</Th>
                <Th numeric>{t('Direct costs')}</Th><Th numeric>{t('Contribution')}</Th><Th numeric>{t('Margin')}</Th><Th className="w-10" />
              </tr>
            </THead>
            <TBody>
              {list.data.items.map((p) => (
                <Tr key={p.id} className={p.status === 'archived' ? 'opacity-60' : ''}>
                  <Td>
                    <div className="flex items-center gap-2 font-medium">{p.name}{p.status === 'archived' && <Badge>{t('Archived')}</Badge>}</div>
                    <div className="text-xs text-ink-subtle">
                      {enumLabel(p.pricingModel)}{p.defaultPrice && ` · ${formatMoney(p.defaultPrice, p.currency)}${p.billingInterval ? ` / ${enumLabel(p.billingInterval).toLowerCase()}` : ''}`}
                    </div>
                  </Td>
                  <Td numeric>{p.payingCustomers || '—'}</Td>
                  <Td numeric>{p.mrrUsd === null ? <span className="text-xs text-ink-faint">{t('No rate')}</span> : p.mrrUsd ? formatMoney(p.mrrUsd) : '—'}</Td>
                  <Td numeric>{formatMoney(p.revenue)}{p.refunds > 0 && <div className="text-xs text-ink-subtle">{t('after')} {formatMoney(p.refunds)} {t('refunds')}</div>}</Td>
                  <Td numeric className="text-ink-muted">{formatMoney(p.fees)}</Td>
                  <Td numeric className="text-ink-muted">{formatMoney(p.directCosts)}</Td>
                  <Td numeric className={cn('font-medium', p.contribution < 0 && 'text-negative')}>{formatMoney(p.contribution)}</Td>
                  <Td numeric className="text-ink-muted">{p.marginPct === null ? '—' : formatPercent(p.marginPct, 0)}</Td>
                  <Td>
                    {canWrite && <RowMenu items={[
                      { label: t('Edit'), onSelect: () => { setEditing(p); setFormOpen(true); } },
                      { label: p.status === 'active' ? t('Archive') : t('Restore'), onSelect: () => archive.mutate(p) },
                      { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(p); } },
                    ]} />}
                  </Td>
                </Tr>
              ))}
              {list.data.unassigned && (
                <Tr>
                  <Td><div className="font-medium text-ink-muted">{t('No product')}</div><div className="text-xs text-ink-subtle">{t('Payments not linked to a product')}</div></Td>
                  <Td numeric>—</Td><Td numeric>—</Td>
                  <Td numeric>{formatMoney(list.data.unassigned.revenue)}</Td>
                  <Td numeric className="text-ink-muted">{formatMoney(list.data.unassigned.fees)}</Td>
                  <Td numeric className="text-ink-muted">—</Td>
                  <Td numeric className="font-medium">{formatMoney(list.data.unassigned.contribution)}</Td>
                  <Td numeric>—</Td><Td />
                </Tr>
              )}
            </TBody>
          </Table>
        )}
      </Card>
      <p className="mt-2 text-xs text-ink-subtle">{t('To see a product\'s real costs, pick the product on an expense (e.g. its server or bot API costs).')}</p>
      <ProductDialog open={formOpen} onOpenChange={setFormOpen} product={editing} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete product?')}
        description={t('Only products without payments, subscriptions or costs can be deleted. Otherwise archive it.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}
