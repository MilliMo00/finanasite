import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, Card, CardHeader, ConfirmDialog, EmptyState, KpiCard, PageHeader, PageLoader, PeriodFilter, periodRange, Spinner, StatusBadge,
  Table, TBody, Td, Th, THead, Tr, type PeriodValue,
} from '@/components/ui';
import { BarList } from '@/components/charts/BarList';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formError } from '@/lib/form';
import { formatDate, formatMoney, formatPercent } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation } from '@/features/finance/api';
import { RowMenu } from '@/features/finance/RowMenu';
import { useContent, useInfrastructure, type ContentProject } from './api';
import { CostAreaBreakdown, CostAreaKpis, VendorsAndUpcoming } from './CostAreaSections';
import { ProjectDialog } from './GrowthDialogs';
import { OpenRouterCard } from '@/features/metra/OpenRouterCard';
import { t } from '@/lib/i18n';

function usePeriod() {
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  return { period, setPeriod, range: periodRange(period) };
}
const useCanWrite = () => useMe().data?.organization.role !== 'viewer';

function Toolbar({ period, setPeriod, fetching }: { period: PeriodValue; setPeriod: (p: PeriodValue) => void; fetching: boolean }) {
  return <div className="mb-4 flex items-center gap-3"><PeriodFilter value={period} onChange={setPeriod} />{fetching && <Spinner className="size-4" />}</div>;
}

const BarBudget = ({ pct }: { pct: number | null }) => pct === null ? <span className="text-xs text-ink-faint">{t('No budget')}</span> : (
  <div className="w-28" title={t('{0}% of budget used', { 0: pct })}>
    <div className="mb-0.5 text-right text-xs tabular text-ink-muted">{formatPercent(pct, 0)}</div>
    <div className="h-1.5 rounded-full bg-surface-muted"><div className={cn('h-1.5 rounded-full', pct > 100 ? 'bg-negative' : 'bg-brand-600')} style={{ width: `${Math.min(100, pct)}%` }} /></div>
  </div>
);

export function ContentPage() {
  const canWrite = useCanWrite();
  const { period, setPeriod, range } = usePeriod();
  const q = useContent(range);
  const [editing, setEditing] = useState<ContentProject | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<ContentProject | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/content-projects/${id}`));
  if (q.isPending) return <PageLoader />;
  const r = q.data!;
  return (
    <>
      <PageHeader title={t('Content Production')} description={t('Video editing, design, copywriting, UGC and creators — production costs per project and per person.')}
        actions={canWrite && <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="size-4" />{t('Add project')}</Button>} />
      <Toolbar period={period} setPeriod={setPeriod} fetching={q.isFetching} />
      <CostAreaKpis r={r} definition={t('Content = expenses in the Content department or category, or linked to a content project.')} />
      <Card className="mb-5">
        <CardHeader title={t('Projects')} tip={t('All-time cost of each project (paid expenses linked to it) against its budget. Planned = open planned expenses for the project.')} />
        {!r.projects.length ? (
          <EmptyState title={t('No content projects yet')} description={t('Create a project, then pick it on expenses for editors, designers or creators.')}
            action={canWrite && <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="size-4" />{t('Add project')}</Button>} />
        ) : (
          <Table>
            <THead><tr><Th>{t('Project')}</Th><Th>{t('Status')}</Th><Th>{t('Due')}</Th><Th>{t('People')}</Th><Th numeric>{t('Spent')}</Th><Th numeric>{t('Planned')}</Th><Th numeric>{t('Remaining')}</Th><Th>{t('Budget used')}</Th><Th className="w-10" /></tr></THead>
            <TBody>
              {r.projects.map((p) => (
                <Tr key={p.id}>
                  <Td><div className="font-medium">{p.name}</div><div className="text-xs text-ink-subtle">{p.contentType ?? '—'}</div></Td>
                  <Td><StatusBadge status={p.status} /></Td>
                  <Td className="whitespace-nowrap text-ink-muted">{formatDate(p.dueOn)}</Td>
                  <Td className="max-w-48 truncate text-ink-muted" title={p.people ?? ''}>{p.people ?? '—'}</Td>
                  <Td numeric className="font-medium">{formatMoney(p.spent)}</Td>
                  <Td numeric className="text-ink-muted">{p.planned ? formatMoney(p.planned) : '—'}</Td>
                  <Td numeric className={cn(p.remaining !== null && p.remaining < 0 && 'text-negative')}>{p.remaining === null ? '—' : formatMoney(p.remaining)}</Td>
                  <Td><BarBudget pct={p.budgetUsedPct} /></Td>
                  <Td>{canWrite && <RowMenu items={[
                    { label: t('Edit'), onSelect: () => { setEditing(p); setOpen(true); } },
                    { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(p); } },
                  ]} />}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <CostAreaBreakdown r={r} title={t('Content')} />
      <VendorsAndUpcoming r={r} vendorTitle={t('By creator / vendor')} />
      <ProjectDialog open={open} onOpenChange={setOpen} item={editing} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete project?')}
        description={t('Only projects with no linked expenses can be deleted. Otherwise mark it completed or cancelled.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}

export function InfrastructurePage() {
  const { period, setPeriod, range } = usePeriod();
  const q = useInfrastructure(range);
  if (q.isPending) return <PageLoader />;
  const r = q.data!;
  return (
    <>
      <PageHeader title={t('Infrastructure')} description={t('Servers, hosting, domains, APIs, AI services, development and support — what the product costs to run.')} />
      <Toolbar period={period} setPeriod={setPeriod} fetching={q.isFetching} />
      <CostAreaKpis r={r} definition={t('Infrastructure = expenses in the Infrastructure department, or in the Infrastructure or AI categories.')} />
      <CostAreaBreakdown r={r} title={t('Infrastructure')} />
      <div className="mb-5"><OpenRouterCard /></div>
      <VendorsAndUpcoming r={r} />
      <Card>
        <CardHeader title={t('By product')} tip={t('Infrastructure spend in the period by the product it was linked to (on the expense). Unlinked costs are shared.')} />
        {r.byProduct.length ? <BarList items={r.byProduct} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('Nothing spent in this period.')}</p>}
      </Card>
    </>
  );
}
