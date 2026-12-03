import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import {
  Alert, Badge, Button, Card, CardHeader, Input, KpiCard, PageHeader, Spinner, TabPanel, Table, Tabs, TBody, Td, Th, THead, Tr,
} from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formError, todayISO } from '@/lib/form';
import { formatMoney, formatPercent } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation } from '@/features/finance/api';
import { useBudgetMonth, useBudgetYear, type BudgetLine } from './api';
import { t, intlLocale, tName } from '@/lib/i18n';

const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y!, mo! - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = (m: string, style: 'long' | 'short' = 'long') => new Date(m.slice(0, 7) + '-01T00:00:00').toLocaleDateString(intlLocale, { month: style, year: 'numeric' });

/** Spent (solid) + committed (light) against the budget; over-budget turns the bar red. */
function UsageBar({ line }: { line: BudgetLine }) {
  if (line.budget === null) return <span className="text-xs text-ink-faint">{t('No budget')}</span>;
  const cap = Math.max(line.budget, line.projected, 1);
  const spentPct = (Math.min(line.actual, cap) / cap) * 100;
  const committedPct = (Math.min(line.committed, cap - Math.min(line.actual, cap)) / cap) * 100;
  const over = line.actual > line.budget;
  const overProjected = !over && line.projected > line.budget;
  return (
    <div className="w-full min-w-32" title={t('Spent {0} + committed {1} of {2}', { 0: formatMoney(line.actual), 1: formatMoney(line.committed), 2: formatMoney(line.budget) })}>
      <div className="relative flex h-2 overflow-hidden rounded-full bg-surface-muted">
        <div className={over ? 'bg-negative' : 'bg-brand-600'} style={{ width: `${spentPct}%` }} />
        <div className={overProjected ? 'bg-warning/50' : 'bg-brand-600/30'} style={{ width: `${committedPct}%` }} />
        {line.projected > line.budget && <div className="absolute top-0 h-2 w-0.5 bg-ink" style={{ left: `${(line.budget / cap) * 100}%` }} />}
      </div>
    </div>
  );
}

function BudgetInput({ line, month, disabled }: { line: BudgetLine; month: string; disabled: boolean }) {
  const initial = line.budget === null ? '' : String(line.budget);
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  const save = useFinanceMutation((amountUsd: string) => api.put('/budgets', { month, departmentId: line.departmentId, amountUsd }));
  const commit = () => { if (value.trim() !== initial) save.mutate(value.trim()); };
  return (
    <div>
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-2 text-[13px] text-ink-faint">$</span>
        <Input
          aria-label={t('Budget for {0}', { 0: tName(line.name) })}
          className={cn('h-8 w-32 pl-6 text-right tabular', save.error && 'border-negative')}
          inputMode="decimal" placeholder="—" value={value} disabled={disabled || save.isPending}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setValue(initial); }}
        />
      </div>
      {save.error && <p className="mt-0.5 text-[11px] text-negative">{formError(save.error)}</p>}
    </div>
  );
}

export function BudgetsPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const [tab, setTab] = useState('month');
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [year, setYear] = useState(Number(todayISO().slice(0, 4)));
  const data = useBudgetMonth(month);
  const yearData = useBudgetYear(year);
  const copy = useFinanceMutation(() => api.post('/budgets/copy', { fromMonth: shiftMonth(month, -1), toMonth: month }));
  const tt = data.data?.totals;
  const current = month === todayISO().slice(0, 7);

  return (
    <>
      <PageHeader
        title={t('Budgets')}
        description={t('Set a monthly spending limit per department and compare it with what was actually spent. Committed = planned and expected recurring payments not yet paid.')}
      />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'month', label: t('Monthly') }, { value: 'year', label: t('Year overview') }]}>
        <TabPanel value="month">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t('Previous month')}><ChevronLeft className="size-4" /></Button>
            <h2 className="min-w-36 text-center text-[15px] font-semibold">{monthLabel(month)}</h2>
            <Button variant="secondary" size="sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label={t('Next month')}><ChevronRight className="size-4" /></Button>
            {!current && <Button variant="ghost" size="sm" onClick={() => setMonth(todayISO().slice(0, 7))}>{t('This month')}</Button>}
            {data.isFetching && <Spinner className="size-4" />}
            {canWrite && (
              <Button variant="secondary" size="sm" className="ml-auto" loading={copy.isPending} onClick={() => copy.mutate(undefined)}
                title={t('Fills departments that have no budget this month with last month\'s amounts')}>
                <Copy className="size-4" />{t('Copy from')} {monthLabel(shiftMonth(month, -1), 'short')}
              </Button>
            )}
          </div>
          {copy.error && <div className="mb-4"><Alert>{formError(copy.error)}</Alert></div>}

          <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label={t('Total budget')} explanation={t('Sum of the budgets set for this month.')} value={formatMoney(tt?.budget ?? 0)} insufficientData={!!tt && tt.budget === 0} />
            <KpiCard label={t('Spent (budgeted depts)')} explanation={t('Paid expenses this month in departments that have a budget.')} value={formatMoney(tt?.actualBudgeted ?? 0)}
              footnote={tt && tt.budget > 0 ? t('{0} of budget', { 0: formatPercent((tt.actualBudgeted / tt.budget) * 100, 0) }) : undefined} />
            <KpiCard label={t('Committed')} explanation={t('Planned expenses and expected recurring payments due this month that are not paid yet. Not counted as spent.')} value={formatMoney(tt?.committed ?? 0)} />
            <KpiCard label={t('Over budget')} explanation={t('Departments where paid expenses already exceed the budget.')} value={String(tt?.overBudgetCount ?? 0)} />
          </div>

          <Card>
            {data.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : (
              <Table>
                <THead>
                  <tr><Th>{t('Department')}</Th><Th numeric>{t('Budget')}</Th><Th numeric>{t('Spent')}</Th><Th numeric>{t('Committed')}</Th><Th numeric>{t('Remaining')}</Th><Th numeric>{t('Variance')}</Th><Th className="w-48">{t('Usage')}</Th></tr>
                </THead>
                <TBody>
                  {data.data!.lines.map((l) => (
                    <Tr key={l.departmentId ?? 'unassigned'}>
                      <Td className="font-medium">
                        {tName(l.name)}
                        {l.departmentId === null && <div className="text-xs font-normal text-ink-subtle">{t('Expenses without a department')}</div>}
                        {l.archived && <Badge className="ml-2">{t('Archived')}</Badge>}
                      </Td>
                      <Td numeric>{l.departmentId ? <div className="flex justify-end"><BudgetInput line={l} month={month} disabled={!canWrite} /></div> : <span className="text-ink-faint">—</span>}</Td>
                      <Td numeric>{formatMoney(l.actual)}</Td>
                      <Td numeric className="text-ink-muted">{formatMoney(l.committed)}</Td>
                      <Td numeric className={cn(l.remaining !== null && l.remaining < 0 && 'text-negative')}>{l.remaining === null ? '—' : formatMoney(l.remaining)}</Td>
                      <Td numeric>
                        {l.variance === null ? '—' : (
                          <span className={l.variance > 0 ? 'text-negative' : 'text-positive'}>
                            {l.variance > 0 ? '+' : ''}{formatMoney(l.variance)}
                            {l.variancePct !== null && <span className="ml-1 text-xs">({l.variancePct > 0 ? '+' : ''}{formatPercent(l.variancePct, 0)})</span>}
                          </span>
                        )}
                      </Td>
                      <Td><UsageBar line={l} /></Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          <p className="mt-2 text-xs text-ink-subtle">{t('Variance = spent − budget: positive (red) means over budget. The bar shows spent (solid) and committed (light); a black tick marks the budget when projected spending exceeds it.')}</p>
        </TabPanel>

        <TabPanel value="year">
          <div className="mb-4 flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setYear(year - 1)} aria-label={t('Previous year')}><ChevronLeft className="size-4" /></Button>
            <h2 className="min-w-16 text-center text-[15px] font-semibold">{year}</h2>
            <Button variant="secondary" size="sm" onClick={() => setYear(year + 1)} aria-label={t('Next year')}><ChevronRight className="size-4" /></Button>
          </div>
          <Card>
            <CardHeader title={t('Budget vs spent, {0}', { 0: year })} tip={t('All departments combined. Spent includes expenses in departments without a budget.')} />
            {yearData.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : (
              <Table>
                <THead><tr><Th>{t('Month')}</Th><Th numeric>{t('Budget')}</Th><Th numeric>{t('Spent')}</Th><Th numeric>{t('Difference')}</Th><Th className="w-10" /></tr></THead>
                <TBody>
                  {yearData.data!.map((r) => {
                    const diff = r.budget === null ? null : r.budget - r.actual;
                    return (
                      <Tr key={r.month} className="cursor-pointer" onClick={() => { setMonth(r.month.slice(0, 7)); setTab('month'); }}>
                        <Td className="font-medium">{monthLabel(r.month)}</Td>
                        <Td numeric>{r.budget === null ? <span className="text-ink-faint">—</span> : formatMoney(r.budget)}</Td>
                        <Td numeric>{formatMoney(r.actual)}</Td>
                        <Td numeric className={cn(diff !== null && (diff < 0 ? 'text-negative' : 'text-positive'))}>{diff === null ? '—' : `${diff < 0 ? 'over by ' : 'under by '}${formatMoney(Math.abs(diff))}`}</Td>
                        <Td><ChevronRight className="size-4 text-ink-faint" /></Td>
                      </Tr>
                    );
                  })}
                </TBody>
              </Table>
            )}
          </Card>
        </TabPanel>
      </Tabs>
    </>
  );
}
