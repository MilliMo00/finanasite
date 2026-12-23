import { useState, type ReactNode } from 'react';
import { CartesianGrid, Bar, BarChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ExternalLink, Plus } from 'lucide-react';
import {
  Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, KpiCard, PageHeader, PageLoader, PeriodFilter, periodRange, Spinner,
  type PeriodValue,
} from '@/components/ui';
import { BarList } from '@/components/charts/BarList';
import { AXIS_TEXT, GRID, SERIES } from '@/components/charts/theme';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formError } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { intlLocale, t } from '@/lib/i18n';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation, useReference, type Expense } from '@/features/finance/api';
import { ExpenseDialog } from '@/features/finance/ExpenseDialog';
import { RowMenu } from '@/features/finance/RowMenu';
import { useMarketing } from '@/features/operations/api';
import { CostAreaBreakdown, CostAreaKpis } from '@/features/operations/CostAreaSections';
import { FreeMoneyKpi } from '@/features/overview/FreeMoney';
import { useStrategy, type Outcome, type Strategy, type StrategyResult } from './api';
import { OUTCOME, ResultDialog, STRATEGY_STATUS, StrategyDialog } from './StrategyDialogs';

const int = (n: number | null) => (n === null ? '—' : n.toLocaleString(intlLocale));
const OUTCOME_TONE: Record<Outcome, 'positive' | 'negative' | 'neutral'> = { worked: 'positive', did_not_work: 'negative', unclear: 'neutral' };
const STATUS_TONE: Record<string, 'brand' | 'neutral' | 'warning'> = { active: 'brand', draft: 'neutral', paused: 'warning', completed: 'neutral', cancelled: 'neutral' };
const GROUPS: Array<{ title: string; statuses: string[]; empty: string }> = [
  { title: 'Trying now', statuses: ['active', 'paused'], empty: 'Nothing running. Move a planned strategy to "Trying now" when you start it.' },
  { title: 'In plans', statuses: ['draft'], empty: 'Write down ideas you want to try: what, where, how much.' },
  { title: 'Tested', statuses: ['completed', 'cancelled'], empty: 'Strategies you finished or dropped, with what you learned.' },
];

/** "METRA sign-ups: 20 → 50 in 10 days (+150%)": the change around the start, a hint, not proof. */
function Background({ b }: { b: NonNullable<Strategy['background']> }) {
  const d = b.signupsBefore > 0 ? ((b.signupsAfter - b.signupsBefore) / b.signupsBefore) * 100 : null;
  return (
    <span title={t('All METRA sign-ups in the {0} days since the start vs the {0} days before it. Other things also change sign-ups, so this is a hint, not proof.', { 0: b.days })}>
      {t('METRA sign-ups {0} → {1} in {2} d.', { 0: int(b.signupsBefore), 1: int(b.signupsAfter), 2: b.days })}
      {d !== null && <span className={cn('ml-1 font-medium', d > 0 ? 'text-positive' : d < 0 ? 'text-negative' : '')}>{d > 0 ? '+' : ''}{d.toFixed(0)}%</span>}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] text-ink-faint">{label}</div>
      <div className="truncate text-[14px] font-semibold tabular text-ink" title={hint}>{value}</div>
    </div>
  );
}

function StrategyCard({ s, onOpen, onNote, onPay, menu }: { s: Strategy; onOpen: () => void; onNote?: () => void; onPay?: () => void; menu?: ReactNode }) {
  return (
    <Card className="flex flex-col p-4 transition-shadow hover:shadow-pop">
      <button type="button" onClick={onOpen} className="text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[14.5px] font-semibold text-ink">{s.name}</div>
            <div className="truncate text-[12px] text-ink-subtle">
              {[s.platform, s.startOn && `${formatDate(s.startOn)}${s.endOn ? ` – ${formatDate(s.endOn)}` : ''}`].filter(Boolean).join(' · ') || t('No dates yet')}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge tone={STATUS_TONE[s.status] ?? 'neutral'}>{t(STRATEGY_STATUS[s.status] ?? s.status)}</Badge>
            {s.outcome && <Badge tone={OUTCOME_TONE[s.outcome]}>{t(OUTCOME[s.outcome])}</Badge>}
          </div>
        </div>
        {s.notes && <p className="mt-2 line-clamp-2 text-[12.5px] text-ink-muted">{s.notes}</p>}
        <div className="mt-3 grid grid-cols-4 gap-2 border-t border-border pt-3">
          <Stat label={t('Spent')} value={s.spend ? formatMoney(s.spend) : '—'} hint={s.budgetUsd ? (s.spend ? t('of {0} · {1} left', { 0: formatMoney(s.budgetUsd), 1: formatMoney(Math.max(0, Number(s.budgetUsd) - s.spend)) }) : t('Budget {0}', { 0: formatMoney(s.budgetUsd) })) : undefined} />
          <Stat label={t('Audience')} value={int(s.results.audience)} />
          <Stat label={t('Sign-ups')} value={int(s.results.signups)} />
          <Stat label={t('Per sign-up')} value={s.costPerSignup === null ? '—' : formatMoney(s.costPerSignup)} />
        </div>
      </button>
      <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-ink-subtle">
        <span className="min-w-0 truncate">
          {s.background ? <Background b={s.background} /> : s.results.lastOn ? t('Last note {0}', { 0: formatDate(s.results.lastOn) }) : t('No results noted yet')}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {onPay && <Button size="sm" variant="secondary" onClick={onPay}>{t('Record a payment')}</Button>}
          {onNote && s.status !== 'draft' && <Button size="sm" variant="secondary" onClick={onNote}>{t('Note a result')}</Button>}
          {menu}
        </span>
      </div>
    </Card>
  );
}

function WeeklyChart({ data, start }: { data: Array<{ week: string; signups: number; deposited: number }>; start: string }) {
  const fmt = (v: string) => new Date(`${v}T00:00:00`).toLocaleDateString(intlLocale, { day: 'numeric', month: 'short' });
  const startWeek = data.reduce<string | null>((w, x) => (x.week <= start ? x.week : w), null);
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} barGap={2} barCategoryGap="22%" margin={{ left: 0, right: 8, top: 14 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="week" tickFormatter={fmt} tick={{ fill: AXIS_TEXT, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={12} />
        <YAxis allowDecimals={false} tick={{ fill: AXIS_TEXT, fontSize: 11 }} tickLine={false} axisLine={false} width={34} />
        {startWeek && <ReferenceLine x={startWeek} stroke="#0f172a" strokeDasharray="4 3" label={{ value: t('start'), position: 'top', fill: AXIS_TEXT, fontSize: 11 }} />}
        <Tooltip cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} content={({ active, payload, label }) => active && payload?.length ? (
          <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
            <div className="mb-1 font-medium text-ink">{t('Week of {0}', { 0: fmt(String(label)) })}</div>
            {payload.map((p) => <div key={String(p.dataKey)} className="flex justify-between gap-6 text-ink-muted"><span>{p.name}</span><span className="font-medium text-ink tabular">{int(Number(p.value))}</span></div>)}
          </div>
        ) : null} />
        <Bar dataKey="signups" name={t('Sign-ups')} fill={SERIES.revenue} radius={[3, 3, 0, 0]} maxBarSize={16} isAnimationActive={false} />
        <Bar dataKey="deposited" name={t('Topped up')} fill={SERIES.profit} radius={[3, 3, 0, 0]} maxBarSize={16} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function StrategyView({ id, onClose, onEdit, onPay, canWrite }: { id: string | null; onClose: () => void; onEdit: (s: Strategy) => void; onPay: (s: Strategy, expenseId?: string) => void; canWrite: boolean }) {
  const q = useStrategy(id);
  const [result, setResult] = useState<{ open: boolean; item: StrategyResult | null }>({ open: false, item: null });
  const [deleting, setDeleting] = useState<StrategyResult | null>(null);
  const del = useFinanceMutation((rid: string) => api.delete(`/campaigns/${id}/results/${rid}`));
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const delExpense = useFinanceMutation((eid: string) => api.delete(`/expenses/${eid}`));
  const s = q.data;
  return (
    <>
      <Dialog open={!!id} onOpenChange={(o) => !o && onClose()} size="lg" title={s?.name ?? t('Strategy')}
        description={s ? [t(STRATEGY_STATUS[s.status] ?? s.status), s.platform, s.startOn && `${formatDate(s.startOn)}${s.endOn ? ` – ${formatDate(s.endOn)}` : ''}`].filter(Boolean).join(' · ') : undefined}
        footer={s && canWrite ? <>
          <Button variant="secondary" onClick={() => onEdit(s)}>{t('Edit strategy')}</Button>
          <Button variant="secondary" onClick={() => onPay(s)}>{t('Record a payment')}</Button>
          <Button onClick={() => setResult({ open: true, item: null })}><Plus className="size-4" />{t('Note a result')}</Button>
        </> : undefined}>
        {!s ? <PageLoader /> : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 text-[13px]">
            {s.outcome && (
              <div className={cn('rounded-lg border px-4 py-3', s.outcome === 'worked' ? 'border-positive/30 bg-positive/5' : s.outcome === 'did_not_work' ? 'border-negative/30 bg-negative/5' : 'border-border bg-surface-muted/50')}>
                <div className="font-semibold">{t(OUTCOME[s.outcome])}</div>
                {s.conclusion && <p className="mt-1 whitespace-pre-line text-ink-muted">{s.conclusion}</p>}
              </div>
            )}
            {s.notes && <section><h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-faint">{t('The strategy')}</h4><p className="whitespace-pre-line text-ink">{s.notes}</p></section>}
            {!!s.links.length && (
              <section>
                <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-faint">{t('Links')}</h4>
                <ul className="grid gap-1">
                  {s.links.map((l, i) => (
                    <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-brand-700 hover:underline">
                      <ExternalLink className="size-3.5 shrink-0" /><span className="truncate">{l.label ?? l.url}</span>{l.label && <span className="truncate text-ink-faint">{l.url}</span>}
                    </a></li>
                  ))}
                </ul>
              </section>
            )}
            <section className="grid grid-cols-2 gap-3 rounded-lg border border-border p-4 sm:grid-cols-5">
              <Stat label={t('Spent')} value={s.spend ? formatMoney(s.spend) : '—'} />
              <Stat label={t('Audience')} value={int(s.results.audience)} />
              <Stat label={t('Sign-ups')} value={int(s.results.signups)} />
              <Stat label={t('Started paying')} value={int(s.results.paying)} />
              <Stat label={t('Money it brought')} value={s.results.revenue === null ? '—' : formatMoney(s.results.revenue)} />
              <Stat label={t('Per sign-up')} value={s.costPerSignup === null ? '—' : formatMoney(s.costPerSignup)} />
              <Stat label={t('Per paying user')} value={s.costPerPaying === null ? '—' : formatMoney(s.costPerPaying)} />
              <Stat label={t('Budget used')} value={s.budgetUsedPct === null ? '—' : `${s.budgetUsedPct.toFixed(0)}%`} />
            </section>

            {s.startOn && (
              <section>
                <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-faint">{t('METRA sign-ups around the start')}</h4>
                {s.weeklySignups.length ? <>
                  <WeeklyChart data={s.weeklySignups} start={s.startOn} />
                  <p className="text-[12px] text-ink-subtle">
                    {s.background && <><Background b={s.background} />{s.background.firstPaymentsBefore + s.background.firstPaymentsAfter > 0 && <>{' · '}{t('first payments {0} → {1}', { 0: int(s.background.firstPaymentsBefore), 1: int(s.background.firstPaymentsAfter) })}</>}. </>}
                    {t('All of METRA, by week: the effect of a strategy often comes weeks later and other things change sign-ups too.')}
                  </p>
                </> : <p className="text-ink-subtle">{t('No METRA sign-ups around these dates yet.')}</p>}
              </section>
            )}

            <section>
              <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-faint">{t('What it brought, over time')}</h4>
              {!s.resultLog.length ? <p className="text-ink-subtle">{t('Nothing noted yet. Each time you see an effect (subscribers, sign-ups, payments), add a note with the date.')}</p> : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {s.resultLog.map((r) => (
                    <li key={r.id} className="flex gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
                          <span className="font-medium text-ink">{formatDate(r.observedOn)}</span>
                          {[
                            [t('Audience'), r.audience === null ? null : int(r.audience)],
                            [t('Sign-ups'), r.signups === null ? null : int(r.signups)],
                            [t('Paying'), r.paying === null ? null : int(r.paying)],
                            [t('Money'), r.revenueUsd === null ? null : formatMoney(r.revenueUsd)],
                          ].filter(([, v]) => v !== null).map(([k, v]) => (
                            <span key={k} className="text-ink-subtle">{k}: <span className="font-semibold tabular text-ink">{v}</span></span>
                          ))}
                        </div>
                        {r.note && <p className="mt-0.5 whitespace-pre-line text-ink-muted">{r.note}</p>}
                      </div>
                      {canWrite && <div className="shrink-0"><RowMenu items={[
                        { label: t('Edit'), onSelect: () => setResult({ open: true, item: r }) },
                        { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(r); } },
                      ]} /></div>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h4 className="mb-1 flex items-baseline justify-between gap-3 text-[12px] font-semibold uppercase tracking-wider text-ink-faint">
                <span>{t('Payments')}</span>
                {s.budgetUsd ? <span className="normal-case tracking-normal text-ink-subtle">{t('paid {0} of {1} · {2} left', { 0: formatMoney(s.spend), 1: formatMoney(s.budgetUsd), 2: formatMoney(Math.max(0, Number(s.budgetUsd) - s.spend)) })}</span> : null}
              </h4>
              {!s.expenses.length ? <p className="text-ink-subtle">{t('No payments yet. "Record a payment" creates an expense from the wallet you choose; pay in parts — add each part when you pay it.')}</p> : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {s.expenses.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0 truncate"><span className="mr-2 text-ink-faint">{formatDate(e.occurredOn)}</span>{e.description ?? e.vendor ?? '—'}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        <span className="font-medium tabular">{formatMoney(e.amountUsd)}</span>
                        {canWrite && <RowMenu items={[
                          { label: t('Edit'), onSelect: () => onPay(s, e.id) },
                          { label: t('Delete'), danger: true, onSelect: () => { delExpense.reset(); setRemoving({ id: e.id, label: `${formatDate(e.occurredOn)} · ${formatMoney(e.amountUsd)}` }); } },
                        ]} />}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </Dialog>
      {id && <ResultDialog open={result.open} onOpenChange={(o) => setResult((r) => ({ ...r, open: o }))} strategyId={id} item={result.item} />}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={t('Delete this payment?')}
        description={t('The expense {0} is deleted: it leaves the spend of the strategy and the wallet balance goes back up.', { 0: removing?.label ?? '' })}
        loading={delExpense.isPending} error={formError(delExpense.error)} onConfirm={() => delExpense.mutate(removing!.id, { onSuccess: () => setRemoving(null) })} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete this note?')} description={t('The note is removed from the strategy. Its expenses stay.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}

/** Marketing: the strategies tried and planned, what each cost and brought, and the marketing spend. */
export function MarketingPage() {
  const canWrite = useMe().data?.organization.role !== 'viewer';
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const q = useMarketing(periodRange(period));
  const [editing, setEditing] = useState<{ open: boolean; item: Strategy | null }>({ open: false, item: null });
  const [viewing, setViewing] = useState<string | null>(null);
  const [noting, setNoting] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Strategy | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/campaigns/${id}`));
  const ref = useReference().data;
  const [paying, setPaying] = useState<{ s: Strategy; expense: Expense | null } | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  // Edit a payment: load the full expense first, then open the usual expense form.
  const pay = async (s: Strategy, expenseId?: string) => {
    setPayError(null);
    if (!expenseId) return setPaying({ s, expense: null });
    try { setPaying({ s, expense: await api.get<Expense>(`/expenses/${expenseId}`) }); } catch (e) { setPayError(formError(e) ?? t('Could not open the payment')); }
  };
  const marketingCat = ref?.categories.find((c) => !c.parentId && c.name === 'Marketing')?.id ?? '';
  if (q.isPending) return <PageLoader />;
  const r = q.data!;
  const list = r.campaigns;
  const tt = r.campaignTotals;
  const add = () => setEditing({ open: true, item: null });
  return (
    <>
      <PageHeader title={t('Marketing')} description={t('Strategies we tried and want to try: what each cost, where we buy it, and what it brought over time.')}
        actions={canWrite && <Button onClick={add}><Plus className="size-4" />{t('Add strategy')}</Button>} />

      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <FreeMoneyKpi label="Free for tests" />
        <KpiCard label={t('Trying now')} explanation={t('Strategies with the status "Trying now".')} value={tt.active} footnote={t('{0} planned', { 0: tt.planned })} />
        <KpiCard label={t('Spent on strategies')} explanation={t('All paid expenses linked to a strategy, since the start.')} value={formatMoney(tt.spend)} />
        <KpiCard label={t('Sign-ups noted')} explanation={t('Sign-ups you noted on the strategies (all time).')} value={int(tt.signups)} footnote={tt.paying ? t('{0} started paying', { 0: tt.paying }) : undefined} />
        <KpiCard label={t('Cost per sign-up')} explanation={t('Spent on strategies ÷ sign-ups noted on them.')} value={tt.costPerSignup === null ? '—' : formatMoney(tt.costPerSignup)}
          insufficientData={tt.costPerSignup === null} footnote={tt.worked || tt.didNotWork ? t('{0} worked · {1} did not', { 0: tt.worked, 1: tt.didNotWork }) : undefined} />
      </div>

      {!list.length ? (
        <Card className="mb-5"><EmptyState title={t('No strategies yet')}
          description={t('Add what you tried or want to try: ads in channels, creators, referrals, SEO… Link its expenses and note what it brought, even weeks later.')}
          action={canWrite && <Button onClick={add}><Plus className="size-4" />{t('Add strategy')}</Button>} /></Card>
      ) : GROUPS.map((g) => {
        const items = list.filter((s) => g.statuses.includes(s.status));
        return (
          <section key={g.title} className="mb-6">
            <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-ink-subtle">{t(g.title)}<span className="font-normal text-ink-faint">{items.length}</span></h2>
            {!items.length ? <p className="rounded-card border border-dashed border-border px-4 py-5 text-[13px] text-ink-faint">{t(g.empty)}</p> : (
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {items.map((s) => (
                  <StrategyCard key={s.id} s={s} onOpen={() => setViewing(s.id)} onNote={canWrite ? () => setNoting(s.id) : undefined} onPay={canWrite ? () => pay(s) : undefined}
                    menu={canWrite ? <RowMenu items={[
                      { label: t('Edit'), onSelect: () => setEditing({ open: true, item: s }) },
                      { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(s); } },
                    ]} /> : undefined} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      <h2 className="mb-3 mt-8 flex flex-wrap items-center gap-3 text-[15px] font-semibold text-ink">{t('Marketing spend')}<PeriodFilter value={period} onChange={setPeriod} />{q.isFetching && <Spinner className="size-4" />}</h2>
      <CostAreaKpis r={r} definition={t('Marketing = expenses in the Marketing department or category, or linked to a strategy.')} />
      <CostAreaBreakdown r={r} title={t('Marketing')} />
      <div className="mb-5 grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('Spend by channel')} tip={t('Strategy-linked spend in the selected period, by the strategy\'s channel.')} />
          {r.byPlatform.length ? <BarList items={r.byPlatform} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('No strategy spend in this period.')}</p>}
        </Card>
        <Card>
          <CardHeader title={t('By vendor')} tip={t('Who the marketing money went to in the selected period.')} />
          {r.byVendor.length ? <BarList items={r.byVendor} max={6} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('Nothing spent in this period.')}</p>}
        </Card>
      </div>

      <StrategyDialog open={editing.open} onOpenChange={(o) => setEditing((e) => ({ ...e, open: o }))} item={editing.item} onSaved={(id) => !editing.item && setViewing(id)} />
      <StrategyView id={viewing} onClose={() => setViewing(null)} canWrite={canWrite} onEdit={(s) => setEditing({ open: true, item: s })} onPay={pay} />
      <ExpenseDialog open={!!paying} onOpenChange={(o) => !o && setPaying(null)} expense={paying?.expense ?? null}
        defaults={paying ? { campaignId: paying.s.id, categoryId: marketingCat, status: 'paid', description: `${paying.s.name} — ${t('payment')}${paying.s.expenseCount ? ` ${paying.s.expenseCount + 1}` : ''}` } : undefined} />
      {payError && <ConfirmDialog open onOpenChange={() => setPayError(null)} title={t('Could not open the payment')} description={payError} onConfirm={() => setPayError(null)} />}
      {noting && <ResultDialog open={!!noting} onOpenChange={(o) => !o && setNoting(null)} strategyId={noting} />}
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete strategy?')}
        description={t('Only strategies with no linked expenses can be deleted. Otherwise mark it "Tested" or "Dropped".')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}
