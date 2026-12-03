import { useEffect } from 'react';
import { CUSTOMER_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { SimpleSelect } from '@/features/finance/fields';
import type { Customer } from './api';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = { name: '', email: '', company: '', registeredOn: '', status: 'lead', acquisitionSource: '', campaignId: '', notes: '' };
type Values = typeof EMPTY;

export function CustomerDialog({ open, onOpenChange, customer, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; customer?: Customer | null; onSaved?: (id: string) => void;
}) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(customer ? {
        name: customer.name, email: customer.email ?? '', company: customer.company ?? '', registeredOn: customer.registeredOn ?? '',
        status: customer.status, acquisitionSource: customer.acquisitionSource ?? '', campaignId: customer.campaignId ?? '', notes: customer.notes ?? '',
      } : { ...EMPTY, registeredOn: todayISO() });
      save.reset();
    }
  }, [open, customer?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: Values) => {
    const body = clean(v);
    return customer ? api.put<{ id: string }>(`/customers/${customer.id}`, body) : api.post<{ id: string }>('/customers', body);
  });
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: (r) => { onOpenChange(false); onSaved?.(r.id); } });
  const derived = !!customer?.statusDerived;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={customer ? t('Edit customer') : t('Add customer')}
      description={t('A person or company that pays you. Add their subscription afterwards to include them in MRR.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{customer ? t('Save changes') : t('Add customer')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name}>{(p) => <Input {...p} {...f.bind('name')} />}</Field>
        <Field label={t('Email')} error={errors.email}>{(p) => <Input {...p} type="email" {...f.bind('email')} />}</Field>
        <Field label={t('Company')} error={errors.company}>{(p) => <Input {...p} {...f.bind('company')} />}</Field>
        <Field label={t('Registered on')} error={errors.registeredOn}>{(p) => <Input {...p} type="date" {...f.bind('registeredOn')} />}</Field>
        <Field label={t('Status')} error={errors.status}
          tip={t('Once a customer has subscriptions, their status follows them automatically (active, trial, churned…).')}
          hint={derived ? t('Set automatically from subscriptions') : undefined}>
          {(p) => <Select {...p} disabled={derived} {...f.bind('status')}>{CUSTOMER_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}
        </Field>
        <Field label={t('Acquisition source')} error={errors.acquisitionSource} hint={t('e.g. Telegram ads, referral, organic')}>{(p) => <Input {...p} {...f.bind('acquisitionSource')} />}</Field>
        {!!ref_?.campaigns.length && <SimpleSelect label={t('Campaign')} value={f.values.campaignId} onChange={(x) => f.set('campaignId', x)} options={ref_.campaigns} error={errors.campaignId} />}
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
