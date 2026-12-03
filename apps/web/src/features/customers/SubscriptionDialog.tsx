import { useEffect } from 'react';
import { BILLING_INTERVALS, SUBSCRIPTION_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { CurrencyField } from '@/features/finance/fields';
import type { Subscription } from './api';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = {
  productId: '', amount: '', currency: 'USD', billingInterval: 'monthly', customIntervalDays: '', status: 'active',
  startedOn: '', trialEndsOn: '', currentPeriodEnd: '', endedOn: '', notes: '',
};
type Values = typeof EMPTY;

export function SubscriptionDialog({ open, onOpenChange, customerId, subscription }: {
  open: boolean; onOpenChange: (o: boolean) => void; customerId: string; subscription?: Subscription | null;
}) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>(EMPTY);
  useEffect(() => {
    if (open) {
      const s = subscription;
      f.setValues(s ? {
        productId: s.productId, amount: String(Number(s.amount)), currency: s.currency, billingInterval: s.billingInterval,
        customIntervalDays: s.customIntervalDays ? String(s.customIntervalDays) : '', status: s.status, startedOn: s.startedOn,
        trialEndsOn: s.trialEndsOn ?? '', currentPeriodEnd: s.currentPeriodEnd ?? '', endedOn: s.endedOn ?? '', notes: s.notes ?? '',
      } : { ...EMPTY, startedOn: todayISO() });
      save.reset();
    }
  }, [open, subscription?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: Values) => {
    const body = clean({ ...v, customerId, customIntervalDays: v.billingInterval === 'custom' ? v.customIntervalDays : '' });
    return subscription ? api.put(`/subscriptions/${subscription.id}`, body) : api.post('/subscriptions', body);
  });
  const errors = fieldErrors(save.error);
  const v = f.values;
  const products = (ref_?.products ?? []).filter((p) => p.status === 'active' || p.id === v.productId);
  const submit = () => save.mutate(v, { onSuccess: () => onOpenChange(false) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={subscription ? t('Edit subscription') : t('Add subscription')}
      description={t('What the customer pays regularly. It counts toward MRR from the start date (or the end of the trial) until it ends.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{subscription ? t('Save changes') : t('Add subscription')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Product')} required error={errors.productId}>
          {(p) => (
            <Select {...p} value={v.productId} onChange={(e) => f.set('productId', e.target.value)}>
              <option value="">{t('— Choose —')}</option>
              {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t('Status')} error={errors.status} tip={t('Trials don\'t count toward MRR. Cancelled / expired / paused stop counting on the end date.')}>
          {(p) => <Select {...p} {...f.bind('status')}>{SUBSCRIPTION_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}
        </Field>
        <Field label={t('Price per billing period')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" placeholder="0.00" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.set('currency', c)} error={errors.currency} />
        <Field label={t('Billing interval')} error={errors.billingInterval}>
          {(p) => <Select {...p} {...f.bind('billingInterval')}>{BILLING_INTERVALS.map((b) => <option key={b} value={b}>{enumLabel(b)}</option>)}</Select>}
        </Field>
        {v.billingInterval === 'custom'
          ? <Field label={t('Every N days')} required error={errors.customIntervalDays}>{(p) => <Input {...p} inputMode="numeric" {...f.bind('customIntervalDays')} />}</Field>
          : <div className="hidden sm:block" />}
        <Field label={t('Started on')} required error={errors.startedOn}>{(p) => <Input {...p} type="date" {...f.bind('startedOn')} />}</Field>
        <Field label={t('Trial ends on')} error={errors.trialEndsOn} hint={t('Optional — MRR counts from this date')}>{(p) => <Input {...p} type="date" {...f.bind('trialEndsOn')} />}</Field>
        <Field label={t('Current period ends')} error={errors.currentPeriodEnd} hint={t('Optional — next renewal date')}>{(p) => <Input {...p} type="date" {...f.bind('currentPeriodEnd')} />}</Field>
        <Field label={t('Ended on')} error={errors.endedOn} tip={t('Last day it counts toward MRR is the day before. A future date on an active subscription means it cancels at that date.')}
          hint={t('Leave empty while it runs')}>{(p) => <Input {...p} type="date" {...f.bind('endedOn')} />}</Field>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function EndSubscriptionDialog({ subscription, onOpenChange }: { subscription: Subscription | null; onOpenChange: (o: boolean) => void }) {
  const f = useFormState({ status: 'cancelled', endedOn: '' });
  useEffect(() => { if (subscription) { f.setValues({ status: 'cancelled', endedOn: todayISO() }); end.reset(); } }, [subscription?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = useFinanceMutation((v: { status: string; endedOn: string }) => api.post(`/subscriptions/${subscription!.id}/end`, v));
  const errors = fieldErrors(end.error);
  return (
    <Dialog open={!!subscription} onOpenChange={onOpenChange} size="sm" title={t('End subscription')}
      description={subscription && <>{subscription.productName} {t('stops counting toward MRR from the end date. The history is kept.')}</>}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Back')}</Button><Button loading={end.isPending} onClick={() => end.mutate(f.values, { onSuccess: () => onOpenChange(false) })}>{t('End subscription')}</Button></>}>
      <div className="grid gap-4">
        {formError(end.error) && <Alert>{formError(end.error)}</Alert>}
        <Field label={t('Reason')} error={errors.status}>
          {(p) => <Select {...p} {...f.bind('status')}><option value="cancelled">{t('Cancelled by customer')}</option><option value="expired">{t('Expired (not renewed)')}</option><option value="paused">{t('Paused')}</option></Select>}
        </Field>
        <Field label={t('End date')} error={errors.endedOn}>{(p) => <Input {...p} type="date" {...f.bind('endedOn')} />}</Field>
      </div>
    </Dialog>
  );
}
