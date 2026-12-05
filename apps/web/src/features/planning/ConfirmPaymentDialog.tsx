import { useEffect } from 'react';
import { Alert, Button, Dialog, Field, Input, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { AccountField, FxField, PaymentMethodField } from '@/features/finance/fields';
import { t } from '@/lib/i18n';

export interface PayTarget {
  /** POST endpoint that confirms the payment, e.g. /recurring/occurrences/:id/pay */
  url: string;
  name: string;
  dueOn: string;
  amount: string;
  currency: string;
}

const EMPTY = { occurredOn: '', amount: '', currency: '', fxRate: '', accountId: '', paymentMethod: '', notes: '' };
type Values = typeof EMPTY;

/** Confirms an expected/planned payment: records the real expense (which then counts toward profit). */
export function ConfirmPaymentDialog({ target, onOpenChange }: { target: PayTarget | null; onOpenChange: (o: boolean) => void }) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>(EMPTY);
  useEffect(() => {
    if (target) {
      f.setValues({ ...EMPTY, occurredOn: todayISO(), amount: String(Number(target.amount)), currency: target.currency });
      pay.reset();
    }
  }, [target?.url]); // eslint-disable-line react-hooks/exhaustive-deps
  const pay = useFinanceMutation((v: Values) => api.post(target!.url, clean(v)));
  const errors = fieldErrors(pay.error);
  const v = f.values;
  const cur = v.currency || target?.currency || 'USD';
  /** Paying from an account in another currency (e.g. the USDT wallet): the amount is entered in that currency. */
  const switchTo = (currency: string, accountId: string) => {
    const back = currency === target?.currency;
    f.setValues({ ...v, currency, accountId, fxRate: '', amount: back ? String(Number(target!.amount)) : (currency === 'USDT' && target?.currency === 'USD' ? v.amount : '') });
  };
  const submit = () => pay.mutate(v, { onSuccess: () => onOpenChange(false) });

  return (
    <Dialog
      open={!!target}
      onOpenChange={onOpenChange}
      title={t('Mark as paid')}
      description={target && <>{t('Records the payment')} <b>{target.name}</b> ({t('due')} {formatDate(target.dueOn)}, {formatMoney(target.amount, target.currency)}) {t('as a paid expense. From then on it counts toward profit.')}</>}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={pay.isPending} onClick={submit}>{t('Confirm payment')}</Button></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(pay.error) && <div className="sm:col-span-2"><Alert>{formError(pay.error)}</Alert></div>}
        <Field label={t('Payment date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Amount paid ({0})', { 0: cur })} required error={errors.amount} hint={cur !== target?.currency ? t('In {0}: the account you pay from holds {0}', { 0: cur }) : t('Change it if the bill differed')}>
          {(p) => <Input {...p} inputMode="decimal" {...f.bind('amount')} />}
        </Field>
        <AccountField ref_={ref_} value={v.accountId} currency={cur} onChange={(x) => f.set('accountId', x)} error={errors.accountId} label={t('Paid from account')} onCurrency={switchTo} />
        {target && <FxField currency={cur} amount={v.amount} value={v.fxRate} onChange={(x) => f.set('fxRate', x)} error={errors.fxRate} />}
        <PaymentMethodField value={v.paymentMethod} onChange={(x) => f.set('paymentMethod', x)} error={errors.paymentMethod} />
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
