import { useEffect, useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { EXPENSE_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api, uploadFile } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useFinanceMutation, useReference, type Expense } from './api';
import { AccountField, CurrencyField, ExpenseCategoryFields, FxField, PaymentMethodField, SimpleSelect } from './fields';
import { t, enumLabel } from '@/lib/i18n';

const EMPTY = {
  kind: 'payment', occurredOn: '', description: '', amount: '', currency: 'USD', fxRate: '', categoryId: '', subcategoryId: '',
  departmentId: '', vendorId: '', vendorName: '', paymentMethod: '', status: 'paid', responsiblePerson: '', employeeId: '',
  campaignId: '', contentProjectId: '', productId: '', receiptAttachmentId: '', accountId: '', notes: '',
  /** Only for an OpenRouter top-up: USD that arrived on the OpenRouter balance (defaults to the amount). */
  received: '',
};
type Values = typeof EMPTY;

const fromExpense = (e: Expense): Values => ({
  kind: e.kind, occurredOn: e.occurredOn, description: e.description, amount: String(Number(e.amount)), currency: e.currency,
  fxRate: e.currency === 'USD' ? '' : String(Number(e.fxRate)), categoryId: e.categoryId ?? '', subcategoryId: e.subcategoryId ?? '',
  departmentId: e.departmentId ?? '', vendorId: e.vendorId ?? '', vendorName: '', paymentMethod: e.paymentMethod ?? '', status: e.status,
  responsiblePerson: e.responsiblePerson ?? '', employeeId: e.employeeId ?? '', campaignId: e.campaignId ?? '',
  contentProjectId: e.contentProjectId ?? '', productId: e.productId ?? '', receiptAttachmentId: e.receiptAttachmentId ?? '', accountId: e.accountId ?? '', notes: e.notes ?? '', received: '',
});

export function ExpenseDialog({ open, onOpenChange, expense, defaults }: {
  open: boolean; onOpenChange: (o: boolean) => void; expense?: Expense | null; defaults?: Partial<Values>;
}) {
  const { data: ref_ } = useReference();
  const f = useFormState<Values>({ ...EMPTY, occurredOn: todayISO() });
  const [receipt, setReceipt] = useState<{ id: string; fileName: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      f.setValues(expense ? fromExpense(expense) : { ...EMPTY, occurredOn: todayISO(), ...defaults });
      setReceipt(expense?.receiptAttachmentId ? { id: expense.receiptAttachmentId, fileName: expense.receiptFileName ?? 'Receipt' } : null);
      setUploadError(null);
      save.reset();
      topUp.reset();
    }
  }, [open, expense?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useFinanceMutation((v: Values) => {
    const { received: _r, ...rest } = v;
    const body = clean({ ...rest, receiptAttachmentId: receipt?.id ?? '', vendorId: v.vendorId === '__new' ? '' : v.vendorId });
    return expense ? api.put(`/expenses/${expense.id}`, body) : api.post('/expenses', body);
  });
  const v = f.values;
  // A top-up of the OpenRouter balance is not a cost: the tokens are recorded as expenses every day from METRA.
  // It is money moved from one account to the OpenRouter balance, so it is saved as a transfer.
  const orAccount = (ref_?.accounts ?? []).find((a) => a.institution === 'OpenRouter' && a.isActive);
  const subName = (ref_?.categories ?? []).find((c) => c.id === v.subcategoryId)?.name;
  const vendorName = v.vendorId === '__new' ? v.vendorName : (ref_?.vendors ?? []).find((x) => x.id === v.vendorId)?.name;
  const isTopUp = !expense && !!orAccount && v.kind === 'payment' && (subName === 'OpenRouter' || /openrouter/i.test(vendorName ?? ''));
  const topUp = useFinanceMutation((x: Values) => api.post('/transfers', clean({
    occurredOn: x.occurredOn, fromAccountId: x.accountId, toAccountId: orAccount!.id, amountSent: x.amount,
    amountReceived: x.received || x.amount, notes: x.description || 'OpenRouter top-up',
  })));
  const active = isTopUp ? topUp : save;
  const errors = fieldErrors(active.error);
  /** Keep the chosen account only while it holds the chosen currency. */
  const keepAccount = (c: string) => ((ref_?.accounts ?? []).find((a) => a.id === v.accountId)?.currency === c ? v.accountId : '');

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const a = await uploadFile<{ id: string; fileName: string }>('/attachments', file);
      setReceipt(a);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : t("Upload failed"));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const submit = () => (isTopUp ? topUp : save).mutate(v, { onSuccess: () => onOpenChange(false) });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={expense ? t('Edit expense') : t('Add expense')}
      description={t('Money the business has spent. Only \'Paid\' expenses reduce profit.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={active.isPending} onClick={submit}>{expense ? t('Save changes') : isTopUp ? t('Record OpenRouter top-up') : t('Add expense')}</Button></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(active.error) && <div className="sm:col-span-2"><Alert>{formError(active.error)}</Alert></div>}
        {isTopUp && (
          <div className="sm:col-span-2">
            <Alert tone="info">
              <span><b>{t('This is a top-up, not an expense')}.</b> {t('OpenRouter spending is already recorded automatically every day from METRA (AI → OpenRouter). A top-up only moves money from your account to the OpenRouter balance: it is saved as a transfer, the OpenRouter balance goes up and the chosen account goes down. Profit does not change, otherwise the tokens would be counted twice.')}</span>
            </Alert>
          </div>
        )}
        <Field label={t('Description')} required className="sm:col-span-2" error={errors.description}>{(p) => <Input {...p} placeholder={t('e.g. Hetzner servers — March')} {...f.bind('description')} />}</Field>
        <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Status')} error={errors.status} tip={t('\'Paid\' counts as an expense. \'Pending\' is not yet paid. \'Void\' is kept for history but never counted.')}>
          {(p) => <Select {...p} {...f.bind('status')}>{EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}
        </Field>
        <Field label={t('Amount')} required error={errors.amount}>{(p) => <Input {...p} inputMode="decimal" placeholder="0.00" {...f.bind('amount')} />}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.setValues({ ...v, currency: c, fxRate: '', accountId: keepAccount(c) })} error={errors.currency} />
        <AccountField ref_={ref_} value={v.accountId} currency={v.currency} onChange={(x) => f.set('accountId', x)} error={errors.accountId ?? errors.fromAccountId} label={t('Paid from account')}
          onCurrency={(currency, accountId) => f.setValues({ ...v, currency, accountId, fxRate: '' })} />
        {isTopUp && (
          <Field label={t('Arrived on OpenRouter ($)')} error={errors.amountReceived} hint={t('Leave empty if it is the same as the amount')}>
            {(p) => <Input {...p} inputMode="decimal" placeholder={v.amount || '0.00'} {...f.bind('received')} />}
          </Field>
        )}
        <FxField currency={v.currency} amount={v.amount} value={v.fxRate} onChange={(x) => f.set('fxRate', x)} error={errors.fxRate} />
        <Field label={t('Type')} tip={t('Use \'Vendor refund\' when a supplier gives money back; it reduces expenses.')}>
          {(p) => <Select {...p} {...f.bind('kind')}><option value="payment">{t('Expense')}</option><option value="refund">{t('Vendor refund')}</option></Select>}
        </Field>
        <ExpenseCategoryFields ref_={ref_} categoryId={v.categoryId} subcategoryId={v.subcategoryId} errors={errors}
          onChange={(categoryId, subcategoryId) => f.setValues({ ...v, categoryId, subcategoryId })} />
        <SimpleSelect label={t('Department')} value={v.departmentId} onChange={(x) => f.set('departmentId', x)} error={errors.departmentId}
          options={(ref_?.departments ?? []).filter((d) => !d.isArchived)} tip={t('Used for budgets: which part of the business this cost belongs to.')} />
        {v.vendorId === '__new' ? (
          <Field label={t('New vendor name')} error={errors.vendorName}>
            {(p) => <div className="flex gap-2"><Input {...p} autoFocus {...f.bind('vendorName')} /><Button variant="ghost" size="sm" className="h-9" onClick={() => f.setValues({ ...v, vendorId: '', vendorName: '' })}>{t('Cancel')}</Button></div>}
          </Field>
        ) : (
          <Field label={t('Vendor')} error={errors.vendorId}>
            {(p) => (
              <Select {...p} value={v.vendorId} onChange={(e) => f.set('vendorId', e.target.value)}>
                <option value="">—</option>
                {(ref_?.vendors ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                <option value="__new">{t('+ Add new vendor…')}</option>
              </Select>
            )}
          </Field>
        )}
        <PaymentMethodField value={v.paymentMethod} onChange={(x) => f.set('paymentMethod', x)} error={errors.paymentMethod} />
        <Field label={t('Responsible person')} error={errors.responsiblePerson}>{(p) => <Input {...p} {...f.bind('responsiblePerson')} />}</Field>
        {!!ref_?.campaigns.length && <SimpleSelect label={t('Marketing campaign')} value={v.campaignId} onChange={(x) => f.set('campaignId', x)} options={ref_.campaigns} />}
        {!!ref_?.contentProjects.length && <SimpleSelect label={t('Content project')} value={v.contentProjectId} onChange={(x) => f.set('contentProjectId', x)} options={ref_.contentProjects} />}
        {!!ref_?.employees.length && <SimpleSelect label={t('Team member paid')} value={v.employeeId} onChange={(x) => f.set('employeeId', x)} options={ref_.employees} />}

        <div className="sm:col-span-2">
          <div className="mb-1.5 text-[13px] font-medium">{t('Receipt')}</div>
          {receipt ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-[13px]">
              <Paperclip className="size-4 text-ink-subtle" />
              <a className="truncate text-brand-700 hover:underline" href={`/api/attachments/${receipt.id}`} target="_blank" rel="noreferrer">{receipt.fileName}</a>
              <button type="button" className="ml-auto rounded p-0.5 text-ink-faint hover:text-ink" onClick={() => setReceipt(null)} aria-label={t('Remove receipt')}><X className="size-4" /></button>
            </div>
          ) : (
            <Button type="button" variant="secondary" size="sm" loading={uploading} onClick={() => fileRef.current?.click()}>
              <Paperclip className="size-4" /> {t('Attach PDF or image')}
            </Button>
          )}
          <input ref={fileRef} type="file" hidden accept="application/pdf,image/png,image/jpeg,image/webp,image/heic" onChange={(e) => onFile(e.target.files?.[0])} />
          {uploadError && <p className="mt-1 text-xs text-negative">{uploadError}</p>}
        </div>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
