import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { PAYMENT_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useQueryClient } from '@tanstack/react-query';
import { useFinanceMutation, useReference, type Payment } from './api';
import { AccountField, CurrencyField, FxField, PaymentMethodField, SimpleSelect } from './fields';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = {
  occurredOn: '', customerId: '', productId: '', categoryId: '', description: '', amount: '', currency: 'USD', fxRate: '',
  feeUsd: '', paymentMethod: '', status: 'completed', accountId: '', transactionReference: '', notes: '',
};
type Values = typeof EMPTY;

const fromPayment = (p: Payment): Values => ({
  occurredOn: p.occurredOn, customerId: p.customerId ?? '', productId: p.productId ?? '', categoryId: p.categoryId ?? '',
  description: p.description ?? '', amount: String(Number(p.amount)), currency: p.currency, fxRate: p.currency === 'USD' ? '' : String(Number(p.fxRate)),
  feeUsd: Number(p.feeUsd) ? String(Number(p.feeUsd)) : '', paymentMethod: p.paymentMethod ?? '', status: p.status === 'completed' || p.status === 'pending' || p.status === 'failed' || p.status === 'cancelled' ? p.status : 'completed',
  accountId: p.accountId ?? '', transactionReference: p.transactionReference ?? '', notes: p.notes ?? '',
});

/** Create or edit an income record. */
export function PaymentDialog({ open, onOpenChange, payment }: { open: boolean; onOpenChange: (o: boolean) => void; payment?: Payment | null }) {
  const { data: ref_ } = useReference();
  const qc = useQueryClient();
  const f = useFormState<Values>({ ...EMPTY, occurredOn: todayISO() });
  const [newCustomer, setNewCustomer] = useState<{ name: string; email: string } | null>(null);
  const refunded = payment && (payment.status === 'refunded' || payment.status === 'partially_refunded');

  useEffect(() => {
    if (open) {
      f.setValues(payment ? fromPayment(payment) : { ...EMPTY, occurredOn: todayISO() });
      setNewCustomer(null);
      save.reset();
    }
  }, [open, payment?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useFinanceMutation(async (v: Values) => {
    let customerId = v.customerId;
    if (newCustomer?.name.trim()) {
      const c = await api.post<{ id: string }>('/customers', { name: newCustomer.name, email: newCustomer.email || null, status: 'active' });
      customerId = c.id;
      await qc.invalidateQueries({ queryKey: ['reference'] });
    }
    const body = clean({ ...v, customerId });
    return payment ? api.put(`/income/${payment.id}`, body) : api.post('/income', body);
  });
  const errors = fieldErrors(save.error);
  const v = f.values;
  const incomeCats = (ref_?.categories ?? []).filter((c) => c.kind === 'income' && !c.isArchived);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={payment ? t('Edit income') : t('Add income')}
      description={t('Money received from a customer. Only completed payments count as revenue.')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
          <Button loading={save.isPending} onClick={() => save.mutate(v, { onSuccess: () => onOpenChange(false) })}>
            {payment ? t('Save changes') : t('Add income')}
          </Button>
        </>
      }
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(v, { onSuccess: () => onOpenChange(false) }); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Status')} error={errors.status} tip={t('Only \'Completed\' counts as revenue. Refund statuses are set automatically when you record a refund.')}>
          {(p) => (
            <Select {...p} {...f.bind('status')} disabled={!!refunded}>
              {refunded && <option value={payment!.status}>{enumLabel(payment!.status)}</option>}
              {PAYMENT_STATUSES.filter((s) => !s.includes('refund')).map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t('Amount')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" placeholder="0.00" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.setValues({ ...v, currency: c, accountId: '' })} error={errors.currency} />
        <FxField currency={v.currency} amount={v.amount} value={v.fxRate} onChange={(x) => f.set('fxRate', x)} error={errors.fxRate} />
        <Field label={t('Fees (USD)')} error={errors.feeUsd} tip={t('Processing or provider fees deducted from this payment. Counted as a cost, so revenue stays the full amount the customer paid.')}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0.00" {...f.bind('feeUsd')} />}
        </Field>

        <div className="sm:col-span-2">
          {newCustomer ? (
            <div className="grid gap-3 rounded-lg border border-dashed border-border-strong p-3 sm:grid-cols-[1fr_1fr_auto]">
              <Field label={t('New customer name')}>{(p) => <Input {...p} value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} />}</Field>
              <Field label={t('Email')}>{(p) => <Input {...p} type="email" value={newCustomer.email} onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })} />}</Field>
              <div className="flex items-end"><Button variant="ghost" size="sm" onClick={() => setNewCustomer(null)}>{t('Cancel')}</Button></div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <SimpleSelect label={t('Customer')} value={v.customerId} onChange={(x) => f.set('customerId', x)} error={errors.customerId}
                options={(ref_?.customers ?? []).map((c) => ({ id: c.id, name: c.email ? `${c.name} · ${c.email}` : c.name }))} />
              <div className="flex items-end"><Button variant="secondary" onClick={() => setNewCustomer({ name: '', email: '' })}><Plus className="size-4" />{t('New')}</Button></div>
            </div>
          )}
        </div>
        <SimpleSelect label={t('Product')} value={v.productId} onChange={(x) => f.set('productId', x)} options={ref_?.products ?? []} error={errors.productId} />
        <SimpleSelect label={t('Revenue category')} value={v.categoryId} onChange={(x) => f.set('categoryId', x)} options={incomeCats} error={errors.categoryId} />
        <PaymentMethodField value={v.paymentMethod} onChange={(x) => f.set('paymentMethod', x)} error={errors.paymentMethod} />
        <AccountField ref_={ref_} value={v.accountId} currency={v.currency} onChange={(x) => f.set('accountId', x)} error={errors.accountId} />
        <Field label={t('Description')} className="sm:col-span-2" error={errors.description}>{(p) => <Input {...p} {...f.bind('description')} />}</Field>
        <Field label={t('Transaction reference')} error={errors.transactionReference} tip={t('Invoice number, bank reference or transaction hash.')}>
          {(p) => <Input {...p} {...f.bind('transactionReference')} />}
        </Field>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** Record (or edit) a refund against an income record. */
export function RefundDialog({ open, onOpenChange, payment, refund }: { open: boolean; onOpenChange: (o: boolean) => void; payment: Payment | null; refund?: Payment | null }) {
  const f = useFormState({ occurredOn: todayISO(), amount: '', fxRate: '', notes: '' });
  const remaining = payment ? Number(payment.amount) - Number(payment.refundedAmount ?? 0) : 0;
  useEffect(() => {
    if (open) {
      f.setValues(refund
        ? { occurredOn: refund.occurredOn, amount: String(Number(refund.amount)), fxRate: refund.currency === 'USD' ? '' : String(Number(refund.fxRate)), notes: refund.notes ?? '' }
        : { occurredOn: todayISO(), amount: remaining > 0 ? String(remaining) : '', fxRate: '', notes: '' });
      save.reset();
    }
  }, [open, payment?.id, refund?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof f.values) =>
    refund ? api.put(`/income/${refund.id}`, clean(v)) : api.post(`/income/${payment!.id}/refunds`, clean(v)),
  );
  const errors = fieldErrors(save.error);
  const currency = refund?.currency ?? payment?.currency ?? 'USD';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={refund ? t('Edit refund') : t('Record refund')}
      description={t('A refund is stored as its own record. The original payment is kept unchanged for history.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={() => save.mutate(f.values, { onSuccess: () => onOpenChange(false) })}>{refund ? t('Save') : t('Record refund')}</Button></>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Refund date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Amount ({0})', { 0: currency })} required error={errors.amount} hint={!refund && payment ? t('Up to {0} {1}', { 0: remaining, 1: currency }) : undefined}>
          {(p) => <Input {...p} inputMode="decimal" {...f.bind('amount')} />}
        </Field>
        <FxField currency={currency} amount={f.values.amount} value={f.values.fxRate} onChange={(x) => f.set('fxRate', x)} error={errors.fxRate} />
        <Field label={t('Notes')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
      </div>
    </Dialog>
  );
}
