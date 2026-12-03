import { useEffect } from 'react';
import { BILLING_INTERVALS } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { CurrencyField, ExpenseCategoryFields, PaymentMethodField, SimpleSelect } from '@/features/finance/fields';
import type { Recurring } from './api';
import { VendorField } from './VendorField';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = {
  name: '', amount: '', currency: 'USD', categoryId: '', subcategoryId: '', departmentId: '', vendorId: '', vendorName: '',
  billingInterval: 'monthly', customIntervalDays: '', startOn: '', nextPaymentOn: '', endOn: '', paymentMethod: '', notes: '',
};
type Values = typeof EMPTY;

const fromRecurring = (r: Recurring): Values => ({
  name: r.name, amount: String(Number(r.amount)), currency: r.currency, categoryId: r.categoryId ?? '', subcategoryId: r.subcategoryId ?? '',
  departmentId: r.departmentId ?? '', vendorId: r.vendorId ?? '', vendorName: '', billingInterval: r.billingInterval,
  customIntervalDays: r.customIntervalDays ? String(r.customIntervalDays) : '', startOn: r.startOn, nextPaymentOn: r.nextPaymentOn ?? '',
  endOn: r.endOn ?? '', paymentMethod: r.paymentMethod ?? '', notes: r.notes ?? '',
});

export function RecurringDialog({ open, onOpenChange, item }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Recurring | null }) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>({ ...EMPTY, startOn: todayISO() });
  useEffect(() => {
    if (open) {
      f.setValues(item ? fromRecurring(item) : { ...EMPTY, startOn: todayISO() });
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useFinanceMutation((v: Values) => {
    const body = clean({
      ...v, vendorId: v.vendorId === '__new' ? '' : v.vendorId, customIntervalDays: v.billingInterval === 'custom' ? v.customIntervalDays : '',
      status: item?.status ?? 'active',
    });
    return item ? api.put(`/recurring/${item.id}`, body) : api.post('/recurring', body);
  });
  const errors = fieldErrors(save.error);
  const v = f.values;
  const submit = () => save.mutate(v, { onSuccess: () => onOpenChange(false) });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={item ? t('Edit recurring expense') : t('Add recurring expense')}
      description={t('A subscription or regular bill. Expected payments are listed ahead of time but count as spent only after you confirm them.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add recurring expense')}</Button></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name}>{(p) => <Input {...p} placeholder={t('e.g. Hetzner servers')} {...f.bind('name')} />}</Field>
        <Field label={t('Amount per payment')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" placeholder="0.00" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.set('currency', c)} error={errors.currency} />
        <Field label={t('Billing interval')} required error={errors.billingInterval}>
          {(p) => <Select {...p} {...f.bind('billingInterval')}>{BILLING_INTERVALS.map((b) => <option key={b} value={b}>{enumLabel(b)}</option>)}</Select>}
        </Field>
        {v.billingInterval === 'custom' ? (
          <Field label={t('Every N days')} required error={errors.customIntervalDays}>{(p) => <Input {...p} inputMode="numeric" placeholder={t('e.g. 45')} {...f.bind('customIntervalDays')} />}</Field>
        ) : <div className="hidden sm:block" />}
        <Field label={t('Start date')} required error={errors.startOn} tip={t('The first billing date. Later payments follow this day of the month.')}>{(p) => <Input {...p} type="date" {...f.bind('startOn')} />}</Field>
        <Field label={t('Next payment')} error={errors.nextPaymentOn} hint={t('Leave empty to calculate from the start date')}>{(p) => <Input {...p} type="date" {...f.bind('nextPaymentOn')} />}</Field>
        <Field label={t('End date')} error={errors.endOn} hint={t('Optional — e.g. when a contract ends')}>{(p) => <Input {...p} type="date" {...f.bind('endOn')} />}</Field>
        <PaymentMethodField value={v.paymentMethod} onChange={(x) => f.set('paymentMethod', x)} error={errors.paymentMethod} />
        <ExpenseCategoryFields ref_={ref_} categoryId={v.categoryId} subcategoryId={v.subcategoryId} errors={errors}
          onChange={(categoryId, subcategoryId) => f.setValues({ ...v, categoryId, subcategoryId })} />
        <SimpleSelect label={t('Department')} value={v.departmentId} onChange={(x) => f.set('departmentId', x)} error={errors.departmentId}
          options={(ref_?.departments ?? []).filter((d) => !d.isArchived || d.id === v.departmentId)} tip={t('Used for budgets and fixed costs per department.')} />
        <VendorField ref_={ref_} vendorId={v.vendorId} vendorName={v.vendorName} errors={errors}
          onChange={(vendorId, vendorName) => f.setValues({ ...v, vendorId, vendorName })} />
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
