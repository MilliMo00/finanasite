import { useEffect } from 'react';
import { BILLING_INTERVALS, PRICING_MODELS } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, useFormState } from '@/lib/form';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { CurrencyField } from '@/features/finance/fields';
import type { ProductRow } from './api';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = { name: '', description: '', pricingModel: 'subscription', defaultPrice: '', currency: 'USD', billingInterval: 'monthly', status: 'active' };
type Values = typeof EMPTY;

export function ProductDialog({ open, onOpenChange, product }: { open: boolean; onOpenChange: (o: boolean) => void; product?: ProductRow | null }) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(product ? {
        name: product.name, description: product.description ?? '', pricingModel: product.pricingModel,
        defaultPrice: product.defaultPrice ? String(Number(product.defaultPrice)) : '', currency: product.currency,
        billingInterval: product.billingInterval ?? '', status: product.status,
      } : EMPTY);
      save.reset();
    }
  }, [open, product?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: Values) => {
    const body = clean({ ...v, billingInterval: v.pricingModel === 'subscription' ? v.billingInterval : '' });
    return product ? api.put(`/products/${product.id}`, body) : api.post('/products', body);
  });
  const errors = fieldErrors(save.error);
  const v = f.values;
  const submit = () => save.mutate(v, { onSuccess: () => onOpenChange(false) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={product ? t('Edit product') : t('Add product')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{product ? t('Save changes') : t('Add product')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name}>{(p) => <Input {...p} {...f.bind('name')} />}</Field>
        <Field label={t('Pricing model')} error={errors.pricingModel}>
          {(p) => <Select {...p} {...f.bind('pricingModel')}>{PRICING_MODELS.map((m) => <option key={m} value={m}>{enumLabel(m)}</option>)}</Select>}
        </Field>
        <Field label={t('Status')} error={errors.status} tip={t('Archived products keep their history but can\'t be chosen for new subscriptions.')}>
          {(p) => <Select {...p} {...f.bind('status')}><option value="active">{t('Active')}</option><option value="archived">{t('Archived')}</option></Select>}
        </Field>
        <Field label={t('Default price')} error={errors.defaultPrice} hint={t('Optional — reference only')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('defaultPrice')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.set('currency', c)} error={errors.currency} />
        {v.pricingModel === 'subscription' && (
          <Field label={t('Billing interval')} error={errors.billingInterval}>
            {(p) => <Select {...p} {...f.bind('billingInterval')}>{BILLING_INTERVALS.map((b) => <option key={b} value={b}>{enumLabel(b)}</option>)}</Select>}
          </Field>
        )}
        <Field label={t('Description')} className="sm:col-span-2" error={errors.description}>{(p) => <Textarea {...p} rows={2} {...f.bind('description')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
