import { useEffect } from 'react';
import { PLANNED_EXPENSE_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useFinanceMutation, useReference } from '@/features/finance/api';
import { CurrencyField, ExpenseCategoryFields, SimpleSelect } from '@/features/finance/fields';
import type { Planned } from './api';
import { VendorField } from './VendorField';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = {
  description: '', amount: '', currency: 'USD', categoryId: '', subcategoryId: '', departmentId: '', vendorId: '', vendorName: '',
  campaignId: '', contentProjectId: '', dueOn: '', status: 'planned', notes: '',
};
type Values = typeof EMPTY;

const fromPlanned = (p: Planned): Values => ({
  description: p.description, amount: String(Number(p.amount)), currency: p.currency, categoryId: p.categoryId ?? '', subcategoryId: p.subcategoryId ?? '',
  departmentId: p.departmentId ?? '', vendorId: p.vendorId ?? '', vendorName: '', campaignId: p.campaignId ?? '', contentProjectId: p.contentProjectId ?? '',
  dueOn: p.dueOn, status: p.status, notes: p.notes ?? '',
});

export function PlannedDialog({ open, onOpenChange, item, defaultDueOn }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Planned | null; defaultDueOn?: string }) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>({ ...EMPTY, dueOn: todayISO() });
  useEffect(() => {
    if (open) {
      f.setValues(item ? fromPlanned(item) : { ...EMPTY, dueOn: defaultDueOn ?? todayISO() });
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useFinanceMutation((v: Values) => {
    const body = clean({ ...v, vendorId: v.vendorId === '__new' ? '' : v.vendorId });
    return item ? api.put(`/planned/${item.id}`, body) : api.post('/planned', body);
  });
  const errors = fieldErrors(save.error);
  const v = f.values;
  const submit = () => save.mutate(v, { onSuccess: () => onOpenChange(false) });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={item ? t('Edit planned expense') : t('Add planned expense')}
      description={t('A future cost you expect to pay. It never affects actual profit until you mark it as paid.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add planned expense')}</Button></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Description')} required className="sm:col-span-2" error={errors.description}>{(p) => <Input {...p} placeholder={t('e.g. New laptop for designer')} {...f.bind('description')} />}</Field>
        <Field label={t('Expected amount')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" placeholder="0.00" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.set('currency', c)} error={errors.currency} />
        <Field label={t('Due date')} required error={errors.dueOn}>{(p) => <Input {...p} type="date" {...f.bind('dueOn')} />}</Field>
        <Field label={t('Status')} error={errors.status} tip={t('Planned → Approved → Due. \'Paid\' is set when you confirm the payment.')}>
          {(p) => <Select {...p} {...f.bind('status')}>{PLANNED_EXPENSE_STATUSES.filter((s) => s !== 'paid').map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}
        </Field>
        <ExpenseCategoryFields ref_={ref_} categoryId={v.categoryId} subcategoryId={v.subcategoryId} errors={errors}
          onChange={(categoryId, subcategoryId) => f.setValues({ ...v, categoryId, subcategoryId })} />
        <SimpleSelect label={t('Department')} value={v.departmentId} onChange={(x) => f.set('departmentId', x)} error={errors.departmentId}
          options={(ref_?.departments ?? []).filter((d) => !d.isArchived || d.id === v.departmentId)} tip={t('Counts toward this department\'s budget as committed spending.')} />
        <VendorField ref_={ref_} vendorId={v.vendorId} vendorName={v.vendorName} errors={errors}
          onChange={(vendorId, vendorName) => f.setValues({ ...v, vendorId, vendorName })} />
        {!!ref_?.campaigns.length && <SimpleSelect label={t('Marketing campaign')} value={v.campaignId} onChange={(x) => f.set('campaignId', x)} options={ref_.campaigns} />}
        {!!ref_?.contentProjects.length && <SimpleSelect label={t('Content project')} value={v.contentProjectId} onChange={(x) => f.set('contentProjectId', x)} options={ref_.contentProjects} />}
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
