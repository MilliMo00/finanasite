import { Fragment, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Alert, Badge, Breakdown, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, Field, Input, PageHeader, PageLoader,
  Select, Spinner, StatusBadge, Table, TBody, Td, Textarea, Th, THead, Tr,
} from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { AccountField, CurrencyField, FxField } from '@/features/finance/fields';
import { RowMenu } from '@/features/finance/RowMenu';
import { useDistributionPreview, usePartners, type Contribution, type Distribution, type DistributionCalc, type Partner } from './api';
import { ProfitSplitSection } from '@/features/metra/MetraAnalytics';
import { t, intlLocale } from '@/lib/i18n';
import { PaybackCard } from './PaybackCard';

const pct = (v: string | number) => `${Number(v).toLocaleString(intlLocale, { maximumFractionDigits: 4 })}%`;

function PartnerDialog({ open, onOpenChange, item, otherActiveShare }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Partner | null; otherActiveShare: number }) {
  const EMPTY = { name: '', email: '', sharePercent: '', isActive: 'true', joinedOn: '', notes: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? { name: item.name, email: item.email ?? '', sharePercent: String(Number(item.sharePercent)), isActive: String(item.isActive), joinedOn: item.joinedOn ?? '', notes: item.notes ?? '' } : EMPTY);
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => {
    const body = { ...clean(v), sharePercent: Number(v.sharePercent || 0), isActive: v.isActive === 'true' };
    return item ? api.put(`/partners/${item.id}`, body) : api.post('/partners', body);
  });
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => onOpenChange(false) });
  const left = Math.max(0, 100 - otherActiveShare);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={item ? t('Edit partner') : t('Add partner')}
      description={t('The share is the default percentage of distributable profit. It can be changed per distribution.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add partner')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required error={errors.name}>{(p) => <Input {...p} {...f.bind('name')} />}</Field>
        <Field label={t('Share %')} required error={errors.sharePercent} hint={t('Up to {0} available among active partners', { 0: pct(left) })}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('sharePercent')} />}</Field>
        <Field label={t('Status')} error={errors.isActive}>{(p) => <Select {...p} {...f.bind('isActive')}><option value="true">{t('Active')}</option><option value="false">{t('Inactive')}</option></Select>}</Field>
        <Field label={t('Partner since')} error={errors.joinedOn}>{(p) => <Input {...p} type="date" {...f.bind('joinedOn')} />}</Field>
        <Field label={t('Email')} className="sm:col-span-2" error={errors.email}>{(p) => <Input {...p} type="email" {...f.bind('email')} />}</Field>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function ContributionDialog({ open, onOpenChange, item, partners }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Contribution | null; partners: Partner[] }) {
  const { data: ref_ } = useReference();
  const EMPTY = { partnerId: '', occurredOn: '', amount: '', currency: 'USD', fxRate: '', accountId: '', notes: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? { partnerId: item.partnerId, occurredOn: item.occurredOn, amount: String(Number(item.amount)), currency: item.currency, fxRate: item.currency === 'USD' ? '' : item.fxRate, accountId: item.accountId ?? '', notes: item.notes ?? '' }
        : { ...EMPTY, occurredOn: todayISO(), partnerId: partners.find((p) => p.isActive)?.id ?? '' });
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => item ? api.put(`/partners/contributions/${item.id}`, clean(v)) : api.post('/partners/contributions', clean(v)));
  const errors = fieldErrors(save.error);
  const v = f.values;
  const submit = () => save.mutate(v, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={item ? t('Edit contribution') : t('Record contribution')}
      description={t('Money a partner put into the company. It increases the account balance but is not revenue.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{t('Save')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Partner')} required error={errors.partnerId}>{(p) => <Select {...p} {...f.bind('partnerId')}><option value="">—</option>{partners.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
        <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Amount')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.setValues({ ...v, currency: c, accountId: '' })} error={errors.currency} />
        <FxField currency={v.currency} amount={v.amount} value={v.fxRate} onChange={(x) => f.set('fxRate', x)} error={errors.fxRate} />
        <AccountField ref_={ref_} value={v.accountId} currency={v.currency} onChange={(x) => f.set('accountId', x)} error={errors.accountId} label={t('Received into account')} />
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** Older snapshots may lack the split fields; derive them from cents so no float error creeps in. */
const cents = (v: string) => Math.round(Number(v) * 100);
const money = (c: number) => (c / 100).toFixed(2);
const paidOutOf = (c: DistributionCalc) => c.allocated ?? money(c.allocations.reduce((tt, a) => tt + cents(a.amount), 0));

function CalcBreakdown({ c }: { c: DistributionCalc }) {
  const row = (label: string, value: string, strong = false, sign = '') => (
    <div className={`flex justify-between gap-4 py-1 ${strong ? 'font-semibold text-ink' : 'text-ink-muted'}`}><span>{label}</span><span className="tabular-nums">{sign}{formatMoney(value)}</span></div>
  );
  const byPct = c.retainedByPercent ?? money(Math.max(0, cents(c.netProfit)) - cents(c.distributable));
  return (
    <div className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-[13px]">
      {row('Revenue', c.profit.revenue)}
      {row(t("Operating expenses"), c.profit.expenses, false, '− ')}
      {row(t("Payment fees"), c.profit.fees, false, '− ')}
      <div className="my-1 border-t border-border" />
      {row(t("Net profit"), c.netProfit, true)}
      {row(t("Kept in company ({0})", { 0: pct(c.retainedPercent) }), byPct, false, '− ')}
      {row('Distributable', c.distributable, true)}
      {c.allocations.map((a) => <div key={a.partnerId} className="flex justify-between gap-4 py-1 pl-3 text-ink-muted"><span>{a.partnerName} · {pct(a.sharePercent)}</span><span className="tabular-nums">{formatMoney(a.amount)}</span></div>)}
      {Number(c.unallocated) !== 0 && <div className="flex justify-between gap-4 py-1 pl-3 text-ink-muted"><span>{t('Not assigned to a partner (shares under 100% or rounding)')}</span><span className="tabular-nums">{formatMoney(c.unallocated)}</span></div>}
      <div className="my-1 border-t border-border" />
      {row(t("Paid to partners"), paidOutOf(c), true)}
      {row(t("Stays in company in total"), c.retained)}
      {c.nothingToDistribute && <p className="mt-2 text-warning">{t('No profit in this period — nothing to distribute. Losses are never distributed.')}</p>}
      {c.period.incomplete && <p className="mt-2 text-warning">{t('The period has not ended yet — figures can still change.')}</p>}
    </div>
  );
}

function DistributionDialog({ open, onOpenChange, item, partners }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Distribution | null; partners: Partner[] }) {
  const [form, setForm] = useState({ periodStart: '', periodEnd: '', retainedPercent: '0', notes: '' });
  const [shares, setShares] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    if (item) {
      setForm({ periodStart: item.periodStart, periodEnd: item.periodEnd, retainedPercent: String(Number(item.retainedPercent)), notes: item.notes ?? '' });
      setShares(Object.fromEntries(item.allocations.map((a) => [a.partnerId, String(Number(a.sharePercent))])));
    } else {
      const d = new Date(); const y = d.getFullYear(), m = d.getMonth();
      const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
      setForm({ periodStart: iso(new Date(y, m - 1, 1)), periodEnd: iso(new Date(y, m, 0)), retainedPercent: '0', notes: '' });
      setShares(Object.fromEntries(partners.filter((p) => p.isActive && Number(p.sharePercent) > 0).map((p) => [p.id, String(Number(p.sharePercent))])));
    }
    save.reset();
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const shareList = Object.entries(shares).filter(([, v]) => v !== '' && Number(v) > 0).map(([partnerId, v]) => ({ partnerId, sharePercent: Number(v) }));
  const shareTotal = shareList.reduce((s, x) => s + x.sharePercent, 0);
  const retained = Number(form.retainedPercent || 0);
  const previewArgs = useMemo(() => (open && retained >= 0 && retained <= 100 && shareList.length
    ? { periodStart: form.periodStart, periodEnd: form.periodEnd, retainedPercent: retained, shares: shareList.map((s) => `${s.partnerId}:${s.sharePercent}`).join(',') } : null),
  [open, form.periodStart, form.periodEnd, retained, JSON.stringify(shareList)]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useDistributionPreview(previewArgs);
  const save = useFinanceMutation(() => {
    const body = { ...form, retainedPercent: retained, notes: form.notes || null, shares: shareList };
    return item ? api.put(`/partners/distributions/${item.id}`, body) : api.post('/partners/distributions', body);
  });
  const errors = fieldErrors(save.error);
  const listed = partners.filter((p) => p.isActive || shares[p.id] !== undefined);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={item ? t('Edit distribution draft') : t('New profit distribution')}
      description={t('Creates a draft from the period\'s net profit. Nothing is paid until you approve it and record the payout.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} disabled={!shareList.length || shareTotal > 100.0001} onClick={() => save.mutate(undefined, { onSuccess: () => onOpenChange(false) })}>{item ? t('Save draft') : t('Create draft')}</Button></>}>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="grid content-start gap-4">
          {formError(save.error) && <Alert>{formError(save.error)}</Alert>}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Period from')} required error={errors.periodStart}>{(p) => <Input {...p} type="date" value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} />}</Field>
            <Field label="to" required error={errors.periodEnd}>{(p) => <Input {...p} type="date" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} />}</Field>
          </div>
          <Field label={t('Keep in company %')} error={errors.retainedPercent} hint={t('Retained earnings: share of net profit that is not distributed')}>
            {(p) => <Input {...p} inputMode="decimal" value={form.retainedPercent} onChange={(e) => setForm({ ...form, retainedPercent: e.target.value })} />}
          </Field>
          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-[13px] font-medium text-ink"><span>{t('Partner shares')}</span><span className={shareTotal > 100.0001 ? 'text-negative' : 'text-ink-subtle'}>{t('Total')} {pct(shareTotal)}</span></div>
            {!listed.length && <p className="text-[13px] text-ink-subtle">{t('Add partners first.')}</p>}
            <div className="grid gap-2">
              {listed.map((p) => (
                <label key={p.id} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="text-ink-muted">{p.name}</span>
                  <span className="flex items-center gap-1"><Input className="w-24 text-right" inputMode="decimal" aria-label={`${p.name} share`} value={shares[p.id] ?? ''} onChange={(e) => setShares({ ...shares, [p.id]: e.target.value })} />%</span>
                </label>
              ))}
            </div>
            {errors.shares && <p className="mt-1 text-xs text-negative">{errors.shares.join(', ')}</p>}
          </div>
          <Field label={t('Notes')} error={errors.notes}>{(p) => <Textarea {...p} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />}</Field>
        </div>
        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[13px] font-medium text-ink">{t('Calculation')} {preview.isFetching && <Spinner className="size-3.5" />}</div>
          {preview.data ? <CalcBreakdown c={preview.data} />
            : preview.error ? <Alert>{formError(preview.error) ?? t('Cannot calculate')}</Alert>
            : <p className="text-[13px] text-ink-subtle">{t('Choose a period and partner shares to see the calculation.')}</p>}
        </div>
      </div>
    </Dialog>
  );
}

function PayDistributionDialog({ item, onOpenChange }: { item: Distribution | null; onOpenChange: (o: boolean) => void }) {
  const { data: ref_ } = useReference();
  const [paidOn, setPaidOn] = useState(todayISO());
  const [accountId, setAccountId] = useState('');
  useEffect(() => { if (item) { setPaidOn(todayISO()); setAccountId(''); pay.reset(); } }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pay = useFinanceMutation(() => api.post(`/partners/distributions/${item!.id}/pay`, { paidOn, accountId: accountId || null }));
  const errors = fieldErrors(pay.error);
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange} title={t('Record payout')}
      description={item ? t('Pays {0} to partners. The payout is not an expense and does not change profit; it lowers the chosen account\'s balance.', { 0: formatMoney(paidOutOf(item.calculation)) }) : undefined}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={pay.isPending} onClick={() => pay.mutate(undefined, { onSuccess: () => onOpenChange(false) })}>{t('Mark as paid')}</Button></>}>
      <div className="grid gap-4">
        {formError(pay.error) && <Alert>{formError(pay.error)}</Alert>}
        <Field label={t('Paid on')} required error={errors.paidOn}>{(p) => <Input {...p} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}</Field>
        <AccountField ref_={ref_} value={accountId} currency="USD" onChange={setAccountId} error={errors.accountId} label={t('Paid from (USD account, optional)')} />
      </div>
    </Dialog>
  );
}

/** "How much can the owners take": all-time profit − already paid, split by shares. */
function OwnersNow({ partners, s }: { partners: Partner[]; s: { allTimeProfitUsd: number; distributedUsd: number; retainedEarningsUsd: number; contributedUsd: number; activeShareTotal: number } }) {
  const available = s.retainedEarningsUsd;
  const active = partners.filter((p) => p.isActive && Number(p.sharePercent) > 0);
  return (
    <Card className="mb-5">
      <CardHeader title={t('How much the owners can take now')}
        tip={t('All profit since the start minus what was already paid out to owners. A loss of earlier months is covered first, only then there is something to split.')} />
      <div className="grid gap-6 px-5 pb-5 lg:grid-cols-2">
        <div>
          <Breakdown rows={[
            { label: t('Profit since the start'), value: formatMoney(s.allTimeProfitUsd), tone: s.allTimeProfitUsd < 0 ? 'negative' : 'positive', hint: t('Same as the running total in the Financial table') },
            { label: t('Already paid to owners'), value: s.distributedUsd ? `−${formatMoney(s.distributedUsd)}` : '—', op: '−' },
            { label: t('Can be split'), value: formatMoney(Math.max(0, available)), op: '=', tone: available > 0 ? 'positive' : undefined },
          ]} />
          {available <= 0 ? (
            <div className="mt-3"><Alert tone="info">{t('Nothing to split yet: the business is {0} in total. The next profitable months first cover this minus; after that the profit can be split.', { 0: formatMoney(available) })}</Alert></div>
          ) : null}
        </div>
        <div>
          <div className="mb-2 text-[12.5px] font-medium text-ink-muted">{t('Each owner’s part')}</div>
          {active.length ? (
            <ul className="grid gap-2 text-[13.5px]">
              {active.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3 rounded-lg bg-surface-muted/60 px-3 py-2">
                  <span><span className="font-medium">{p.name}</span> <span className="text-ink-subtle">· {pct(p.sharePercent)}</span></span>
                  <span className="font-semibold tabular">{formatMoney(Math.max(0, available) * Number(p.sharePercent) / 100)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-[13px] text-ink-subtle">{t('Add the owners and their shares below (Partners).')}</p>}
          <ol className="mt-3 grid list-decimal gap-1 pl-5 text-[12.5px] text-ink-subtle">
            <li>{t('“New distribution” → choose the months → the hub calculates each owner’s part.')}</li>
            <li>{t('Approve it, then mark it paid when you have sent the money. It is not an expense and does not change profit.')}</li>
            <li>{t('The technician bonus (% of profit) is shown month by month below and is paid under Team.')}</li>
          </ol>
        </div>
      </div>
    </Card>
  );
}

export function PartnersPage() {
  const canWrite = useMe().data?.organization.role !== 'viewer';
  const q = usePartners();
  const [partnerDlg, setPartnerDlg] = useState<{ open: boolean; item: Partner | null }>({ open: false, item: null });
  const [contribDlg, setContribDlg] = useState<{ open: boolean; item: Contribution | null }>({ open: false, item: null });
  const [distDlg, setDistDlg] = useState<{ open: boolean; item: Distribution | null }>({ open: false, item: null });
  const [paying, setPaying] = useState<Distribution | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; description: string; label: string; danger: boolean; run: () => Promise<unknown> } | null>(null);
  const act = useFinanceMutation((fn: () => Promise<unknown>) => fn());
  if (q.isPending) return <PageLoader />;
  const { partners, contributions, distributions, summary: s } = q.data!;
  const ask = (title: string, description: string, run: () => Promise<unknown>, label = 'Delete', danger = true) => { act.reset(); setConfirm({ title, description, label, danger, run }); };
  const otherActive = (id?: string) => partners.filter((p) => p.isActive && p.id !== id).reduce((sum, p) => sum + Number(p.sharePercent), 0);

  return (
    <>
      <PageHeader title={t('Partners & Profit')} description={t('Partner shares, money partners put in, and profit distributions. Nothing is distributed automatically — every distribution is a draft you review, approve and pay.')}
        actions={canWrite && <Button onClick={() => setDistDlg({ open: true, item: null })} disabled={!partners.length}><Plus className="size-4" />{t('New distribution')}</Button>} />
      {!!partners.length && Math.abs(s.activeShareTotal - 100) > 0.0001 && (
        <div className="mb-4"><Alert tone="warning">{t('Active partner shares add up to')} {pct(s.activeShareTotal)}{t(', not 100%. The rest of distributable profit stays in the company.')}</Alert></div>
      )}
      <PaybackCard />
      <OwnersNow partners={partners} s={s} />

      <ProfitSplitSection />

      <Card className="mb-5">
        <CardHeader title={t('Profit distributions')} tip={t('Draft → Approved → Paid. Drafts are recalculated when edited or approved; the approved figures are stored as a snapshot.')} />
        {!distributions.length ? (
          <EmptyState title={t('No distributions yet')} description={partners.length ? t('Create a draft for a closed period to see how profit would be split.') : t('Add partners and their shares first.')} />
        ) : (
          <Table>
            <THead><tr><Th>{t('Period')}</Th><Th>{t('Status')}</Th><Th numeric>{t('Net profit')}</Th><Th numeric>{t('Stays in company')}</Th><Th numeric>{t('To partners')}</Th><Th>{t('Paid')}</Th><Th className="w-12" /></tr></THead>
            <TBody>
              {distributions.map((d) => (
                <Fragment key={d.id}>
                  <Tr className="cursor-pointer" onClick={() => setExpanded(expanded === d.id ? null : d.id)}>
                    <Td className="whitespace-nowrap font-medium">{formatDate(d.periodStart)} – {formatDate(d.periodEnd)}</Td>
                    <Td><StatusBadge status={d.status} /></Td>
                    <Td numeric>{formatMoney(d.netProfitUsd)}</Td>
                    <Td numeric className="text-ink-muted">{formatMoney(d.retainedUsd)}</Td>
                    <Td numeric className="font-medium">{formatMoney(paidOutOf(d.calculation))}</Td>
                    <Td className="whitespace-nowrap text-ink-muted">{formatDate(d.paidOn)}</Td>
                    <Td onClick={(e) => e.stopPropagation()}>
                      {canWrite && (
                        <RowMenu items={[
                          ...(d.status === 'draft' ? [
                            { label: t('Edit draft'), onSelect: () => setDistDlg({ open: true, item: d }) },
                            { label: t('Approve'), onSelect: () => ask(t("Approve distribution?"), t("The calculation is redone from current data and stored. Approved amounts count as distributed."), () => api.post(`/partners/distributions/${d.id}/approve`, {}), 'Approve', false) },
                          ] : []),
                          ...(d.status === 'approved' ? [{ label: t('Record payout'), onSelect: () => setPaying(d) }] : []),
                          ...(d.status !== 'cancelled' ? [{ label: t('Cancel'), danger: true, onSelect: () => ask(t("Cancel distribution?"), d.status === 'paid' ? t("The payout is reversed in account balances. Use this only if the money was returned or recorded by mistake.") : t("The distribution will no longer count."), () => api.post(`/partners/distributions/${d.id}/cancel`, {}), t("Cancel distribution")) }] : []),
                          ...(d.status === 'draft' || d.status === 'cancelled' ? [{ label: t('Delete'), danger: true, onSelect: () => ask(t("Delete distribution?"), t("This removes the record (kept in the audit log)."), () => api.delete(`/partners/distributions/${d.id}`)) }] : []),
                        ]} />
                      )}
                    </Td>
                  </Tr>
                  {expanded === d.id && (
                    <tr><td colSpan={7} className="px-5 pb-4"><div className="max-w-lg"><CalcBreakdown c={d.calculation} /></div>{d.notes && <p className="mt-2 text-[13px] text-ink-muted">{d.notes}</p>}</td></tr>
                  )}
                </Fragment>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <CardHeader title={t('Partners')} actions={canWrite && <Button size="sm" variant="secondary" onClick={() => setPartnerDlg({ open: true, item: null })}><Plus className="size-4" />{t('Add partner')}</Button>} />
          {!partners.length ? <EmptyState title={t('No partners yet')} description={t('Add partners with their profit share percentage.')} /> : (
            <Table>
              <THead><tr><Th>{t('Partner')}</Th><Th numeric>{t('Share')}</Th><Th numeric>{t('Put in')}</Th><Th numeric>{t('Distributed')}</Th><Th className="w-12" /></tr></THead>
              <TBody>
                {partners.map((p) => (
                  <Tr key={p.id} className={p.isActive ? '' : 'opacity-60'}>
                    <Td><div className="flex items-center gap-2 font-medium">{p.name}{!p.isActive && <Badge>{t('Inactive')}</Badge>}</div>{p.email && <div className="text-xs text-ink-subtle">{p.email}</div>}</Td>
                    <Td numeric>{pct(p.sharePercent)}</Td>
                    <Td numeric className="text-ink-muted">{formatMoney(p.contributedUsd)}</Td>
                    <Td numeric>{formatMoney(p.distributedUsd)}{p.pendingUsd > 0 && <div className="text-xs text-ink-subtle">{formatMoney(p.pendingUsd)} {t('to pay')}</div>}</Td>
                    <Td>{canWrite && <RowMenu items={[
                      { label: t('Edit'), onSelect: () => setPartnerDlg({ open: true, item: p }) },
                      { label: t('Delete'), danger: true, onSelect: () => ask(t("Delete partner?"), t("Only partners without contributions or distributions can be deleted. Otherwise mark them inactive."), () => api.delete(`/partners/${p.id}`)) },
                    ]} />}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title={t('Contributions')} actions={canWrite && !!partners.length && <Button size="sm" variant="secondary" onClick={() => setContribDlg({ open: true, item: null })}><Plus className="size-4" />{t('Record contribution')}</Button>} />
          {!contributions.length ? <EmptyState title={t('No contributions')} description={t('Money partners put into the company appears here.')} /> : (
            <Table>
              <THead><tr><Th>{t('Date')}</Th><Th>{t('Partner')}</Th><Th numeric>{t('Amount')}</Th><Th>{t('Account')}</Th><Th className="w-12" /></tr></THead>
              <TBody>
                {contributions.map((c) => (
                  <Tr key={c.id}>
                    <Td className="whitespace-nowrap">{formatDate(c.occurredOn)}</Td>
                    <Td>{c.partnerName}</Td>
                    <Td numeric>{formatMoney(c.amount, c.currency)}{c.currency !== 'USD' && <div className="text-xs text-ink-subtle">{formatMoney(c.amountUsd)}</div>}</Td>
                    <Td className="text-ink-muted">{c.accountName ?? '—'}</Td>
                    <Td>{canWrite && <RowMenu items={[
                      { label: t('Edit'), onSelect: () => setContribDlg({ open: true, item: c }) },
                      { label: t('Delete'), danger: true, onSelect: () => ask(t("Delete contribution?"), t("It will no longer count in the account balance."), () => api.delete(`/partners/contributions/${c.id}`)) },
                    ]} />}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </div>

      <PartnerDialog open={partnerDlg.open} onOpenChange={(o) => setPartnerDlg({ ...partnerDlg, open: o })} item={partnerDlg.item} otherActiveShare={otherActive(partnerDlg.item?.id)} />
      <ContributionDialog open={contribDlg.open} onOpenChange={(o) => setContribDlg({ ...contribDlg, open: o })} item={contribDlg.item} partners={partners} />
      <DistributionDialog open={distDlg.open} onOpenChange={(o) => setDistDlg({ ...distDlg, open: o })} item={distDlg.item} partners={partners} />
      <PayDistributionDialog item={paying} onOpenChange={(o) => !o && setPaying(null)} />
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={confirm?.title ?? ''} description={confirm?.description} confirmLabel={confirm?.label} tone={confirm?.danger === false ? 'primary' : 'danger'} loading={act.isPending} error={formError(act.error)}
        onConfirm={() => act.mutate(confirm!.run, { onSuccess: () => setConfirm(null) })} />
    </>
  );
}
