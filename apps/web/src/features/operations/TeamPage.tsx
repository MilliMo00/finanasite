import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { BILLING_INTERVALS, EMPLOYMENT_TYPES, PAY_TYPES } from '@metra/shared';
import {
  Alert, Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, Field, Input, KpiCard, PageHeader, PageLoader, PeriodFilter, periodRange,
  Select, Spinner, Table, TBody, Td, Textarea, Th, THead, Tr, type PeriodValue,
} from '@/components/ui';
import { BarList } from '@/components/charts/BarList';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { AccountField, CurrencyField, FxField, PaymentMethodField, SimpleSelect } from '@/features/finance/fields';
import { RowMenu } from '@/features/finance/RowMenu';
import { useTeam, type Employee } from './api';
import { t, enumLabel, tName, count } from '@/lib/i18n';

function MemberDialog({ open, onOpenChange, item }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Employee | null }) {
  const { data: ref_ } = useReference();
  const EMPTY = { fullName: '', email: '', roleTitle: '', employmentType: 'employee', departmentId: '', compensationAmount: '', compensationCurrency: 'USD', payInterval: 'monthly', profitSharePercent: '', profitShareMinMrr: '', startOn: '', endOn: '', status: 'active', notes: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? {
        fullName: item.fullName, email: item.email ?? '', roleTitle: item.roleTitle ?? '', employmentType: item.employmentType, departmentId: item.departmentId ?? '',
        compensationAmount: item.compensationAmount ? String(Number(item.compensationAmount)) : '', compensationCurrency: item.compensationCurrency,
        payInterval: item.payInterval ?? '', profitSharePercent: item.profitSharePercent ? String(Number(item.profitSharePercent)) : '', profitShareMinMrr: item.profitShareMinMrr ? String(Number(item.profitShareMinMrr)) : '', startOn: item.startOn ?? '', endOn: item.endOn ?? '', status: item.status, notes: item.notes ?? '',
      } : { ...EMPTY, startOn: todayISO() });
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => {
    const body = clean({ ...v, payInterval: v.compensationAmount ? v.payInterval : '' });
    return item ? api.put(`/employees/${item.id}`, body) : api.post('/employees', body);
  });
  const errors = fieldErrors(save.error);
  const v = f.values;
  const submit = () => save.mutate(v, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={item ? t('Edit team member') : t('Add team member')}
      description={t('Agreed pay is used for the monthly commitment and the forecast. Actual payments are recorded with “Record payment”.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add member')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Full name')} required error={errors.fullName}>{(p) => <Input {...p} {...f.bind('fullName')} />}</Field>
        <Field label={t('Role')} error={errors.roleTitle} hint={t('e.g. Video editor, Developer')}>{(p) => <Input {...p} {...f.bind('roleTitle')} />}</Field>
        <Field label={t('Type')} error={errors.employmentType}>{(p) => <Select {...p} {...f.bind('employmentType')}>{EMPLOYMENT_TYPES.map((tt) => <option key={tt} value={tt}>{enumLabel(tt)}</option>)}</Select>}</Field>
        <SimpleSelect label={t('Department')} value={v.departmentId} onChange={(x) => f.set('departmentId', x)} error={errors.departmentId}
          options={(ref_?.departments ?? []).filter((d) => !d.isArchived || d.id === v.departmentId)} placeholder={t('— Team —')} tip={t('Their payments count toward this department\'s budget. Defaults to Team.')} />
        <Field label={t('Agreed pay')} error={errors.compensationAmount} hint={t('Optional')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('compensationAmount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.compensationCurrency} onChange={(c) => f.set('compensationCurrency', c)} error={errors.compensationCurrency} />
        <Field label={t('Paid')} error={errors.payInterval}>
          {(p) => <Select {...p} {...f.bind('payInterval')} disabled={!v.compensationAmount}><option value="">—</option>{BILLING_INTERVALS.filter((b) => b !== 'custom').map((b) => <option key={b} value={b}>{enumLabel(b)}</option>)}</Select>}
        </Field>
        <Field label={t('Bonus: % of net profit')} error={errors.profitSharePercent} hint={t('Optional. Net profit of the month before bonuses.')}>{(p) => <Input {...p} inputMode="decimal" placeholder="20" {...f.bind('profitSharePercent')} />}</Field>
        <Field label={t('Bonus starts at monthly revenue (USD)')} error={errors.profitShareMinMrr} hint={t('Empty = from the first dollar.')}>{(p) => <Input {...p} inputMode="decimal" placeholder="5000" disabled={!v.profitSharePercent} {...f.bind('profitShareMinMrr')} />}</Field>
        <Field label={t('Status')} error={errors.status}>{(p) => <Select {...p} {...f.bind('status')}><option value="active">{t('Active')}</option><option value="inactive">{t('Inactive')}</option></Select>}</Field>
        <Field label={t('Started')} error={errors.startOn}>{(p) => <Input {...p} type="date" {...f.bind('startOn')} />}</Field>
        <Field label={t('Ended')} error={errors.endOn}>{(p) => <Input {...p} type="date" {...f.bind('endOn')} />}</Field>
        <Field label={t('Email')} error={errors.email}>{(p) => <Input {...p} type="email" {...f.bind('email')} />}</Field>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function PayDialog({ person, onOpenChange }: { person: Employee | null; onOpenChange: (o: boolean) => void }) {
  const { data: ref_ } = useReference();
  const EMPTY = { payType: 'salary', occurredOn: '', amount: '', currency: 'USD', fxRate: '', accountId: '', paymentMethod: '', description: '', notes: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (person) {
      f.setValues({
        ...EMPTY, occurredOn: todayISO(), currency: person.compensationCurrency,
        payType: person.employmentType === 'employee' ? 'salary' : 'contractor',
        amount: person.compensationAmount && person.payInterval === 'monthly' ? String(Number(person.compensationAmount)) : '',
      });
      pay.reset();
    }
  }, [person?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pay = useFinanceMutation((v: typeof EMPTY) => api.post(`/employees/${person!.id}/pay`, clean(v)));
  const errors = fieldErrors(pay.error);
  const v = f.values;
  const submit = () => pay.mutate(v, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={!!person} onOpenChange={onOpenChange} title={t('Record payment — {0}', { 0: person?.fullName ?? '' })}
      description={t('Creates a paid expense in the Team category linked to this person. It counts in profit, budgets and Expenses.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={pay.isPending} onClick={submit}>{t('Record payment')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(pay.error) && <div className="sm:col-span-2"><Alert>{formError(pay.error)}</Alert></div>}
        <Field label={t('Type')} error={errors.payType}>{(p) => <Select {...p} {...f.bind('payType')}>{PAY_TYPES.map((tt) => <option key={tt} value={tt}>{enumLabel(tt)}</option>)}</Select>}</Field>
        <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Amount')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.setValues({ ...v, currency: c, fxRate: '', accountId: (ref_?.accounts ?? []).find((a) => a.id === v.accountId)?.currency === c ? v.accountId : '' })} error={errors.currency} />
        <AccountField ref_={ref_} value={v.accountId} currency={v.currency} onChange={(x) => f.set('accountId', x)} error={errors.accountId} label={t('Paid from account')}
          onCurrency={(currency, accountId) => f.setValues({ ...v, currency, accountId, fxRate: '' })} />
        <FxField currency={v.currency} amount={v.amount} value={v.fxRate} onChange={(x) => f.set('fxRate', x)} error={errors.fxRate} />
        <PaymentMethodField value={v.paymentMethod} onChange={(x) => f.set('paymentMethod', x)} error={errors.paymentMethod} />
        <Field label={t('Description')} className="sm:col-span-2" error={errors.description} hint={t('Defaults to e.g. “Salary — Name”')}>{(p) => <Input {...p} {...f.bind('description')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function TeamPage() {
  const canWrite = useMe().data?.organization.role !== 'viewer';
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const q = useTeam(periodRange(period));
  const [editing, setEditing] = useState<Employee | null>(null);
  const [open, setOpen] = useState(false);
  const [paying, setPaying] = useState<Employee | null>(null);
  const [deleting, setDeleting] = useState<Employee | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/employees/${id}`));
  if (q.isPending) return <PageLoader />;
  const tt = q.data!;
  const s = tt.summary;
  const people = Object.entries(s.headcount).filter(([, n]) => n > 0).map(([k, n]) => count(n, k, `${k}s`)).join(' · ');

  return (
    <>
      <PageHeader title={t('Team & Salaries')} description={t('Team members, contractors and freelancers: agreed pay, and every salary, bonus, commission or contractor payment made.')}
        actions={canWrite && <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="size-4" />{t('Add team member')}</Button>} />
      <div className="mb-4 flex items-center gap-3"><PeriodFilter value={period} onChange={setPeriod} />{q.isFetching && <Spinner className="size-4" />}</div>
      {!!s.missingRates.length && <div className="mb-4"><Alert tone="warning">{t('No exchange rate for')} {s.missingRates.join(', ')} {t('— those people are left out of the monthly commitment.')}</Alert></div>}
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Active team')} explanation={t('Active team members by type.')} value={String(tt.items.filter((i) => i.status === 'active').length)} footnote={people || undefined} />
        <KpiCard label={t('Monthly commitment')} explanation={t('Agreed pay of active members, converted to a month (USD). People without agreed pay are not included.')}
          value={formatMoney(s.committedMonthlyUsd)} footnote={s.withoutCompensation ? t('{0} without agreed pay', { 0: s.withoutCompensation }) : undefined} />
        <KpiCard label={t('Paid in period')} explanation={t('Paid expenses linked to a team member in the selected period.')} value={formatMoney(s.paidInPeriod)} />
        <KpiCard label={t('Other team costs')} explanation={t('Team department/category expenses in the period that are not linked to a specific person.')} value={formatMoney(s.unlinkedTeamSpend)} />
      </div>
      <div className="grid gap-5 xl:grid-cols-3 [&>*]:min-w-0">
        <Card className="xl:col-span-2">
          <CardHeader title={t('Team members')} />
          {!tt.items.length ? (
            <EmptyState title={t('No team members yet')} description={t('Add the people you pay to track salaries, bonuses and contractor payments per person.')}
              action={canWrite && <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="size-4" />{t('Add team member')}</Button>} />
          ) : (
            <Table>
              <THead><tr><Th>{t('Name')}</Th><Th>{t('Agreed pay')}</Th><Th numeric>{t('Paid in period')}</Th><Th numeric>{t('This year')}</Th><Th>{t('Last paid')}</Th><Th className="w-24" /></tr></THead>
              <TBody>
                {tt.items.map((e) => (
                  <Tr key={e.id} className={e.status === 'inactive' ? 'opacity-60' : ''}>
                    <Td>
                      <div className="flex items-center gap-2 whitespace-nowrap font-medium">{e.fullName}{e.status === 'inactive' && <Badge>{t('Inactive')}</Badge>}</div>
                      <div className="whitespace-nowrap text-xs text-ink-subtle">{[e.roleTitle, enumLabel(e.employmentType), tName(e.departmentName)].filter(Boolean).join(' · ')}</div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {e.compensationAmount ? <>
                        <div className="text-ink-muted">{formatMoney(e.compensationAmount, e.compensationCurrency)} / {enumLabel(e.payInterval ?? '').toLowerCase()}</div>
                        {e.profitSharePercent && <div className="text-xs text-ink-subtle">{e.profitShareMinMrr ? t('+{0}% of net profit once revenue ≥ {1}', { 0: Number(e.profitSharePercent), 1: formatMoney(e.profitShareMinMrr) }) : t('+{0}% of net profit', { 0: Number(e.profitSharePercent) })}</div>}
                        {(e.payInterval !== 'monthly' || e.compensationCurrency !== 'USD') && (
                          <div className="text-xs text-ink-subtle">{e.monthlyCostUsd === null ? t('No exchange rate') : t('≈ {0} / month', { 0: formatMoney(e.monthlyCostUsd) })}</div>
                        )}
                      </> : <span className="text-ink-faint">—</span>}
                    </Td>
                    <Td numeric className="font-medium">{formatMoney(e.paidInPeriod)}</Td>
                    <Td numeric className="text-ink-muted">{formatMoney(e.paidYtd)}</Td>
                    <Td className="whitespace-nowrap text-ink-muted">{formatDate(e.lastPaidOn)}</Td>
                    <Td>
                      {canWrite && (
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="secondary" onClick={() => setPaying(e)} title={t('Record payment')}>{t('Pay')}</Button>
                          <RowMenu items={[
                            { label: t('Edit'), onSelect: () => { setEditing(e); setOpen(true); } },
                            { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(e); } },
                          ]} />
                        </div>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title={t('Paid by type')} tip={t('Payments to team members in the selected period, by type (from the expense subcategory).')} />
          {s.byPayType.length ? <BarList items={s.byPayType} /> : <p className="px-5 py-10 text-center text-[13px] text-ink-subtle">{t('No team payments in this period.')}</p>}
        </Card>
      </div>
      <MemberDialog open={open} onOpenChange={setOpen} item={editing} />
      <PayDialog person={paying} onOpenChange={(o) => !o && setPaying(null)} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete team member?')}
        description={t('Only people with no recorded payments can be deleted. Otherwise mark them inactive.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}
