import { useEffect } from 'react';
import { CAMPAIGN_STATUSES, PROJECT_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, useFormState } from '@/lib/form';
import { useFinanceMutation } from '@/features/finance/api';
import type { Campaign, ContentProject } from './api';
import { t, enumLabel } from '@/lib/i18n';

const num = (v: number | null) => (v === null ? '' : String(v));

export function CampaignDialog({ open, onOpenChange, item }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Campaign | null }) {
  const EMPTY = { name: '', platform: '', status: 'active', startOn: '', endOn: '', budgetUsd: '', notes: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? { name: item.name, platform: item.platform ?? '', status: item.status, startOn: item.startOn ?? '', endOn: item.endOn ?? '', budgetUsd: num(item.budgetUsd), notes: item.notes ?? '' } : EMPTY);
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => (item ? api.put(`/campaigns/${item.id}`, clean(v)) : api.post('/campaigns', clean(v))));
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={item ? t('Edit campaign') : t('Add campaign')}
      description={t('Link expenses to the campaign (spend) and customers to it (acquisition) to see CAC, ROAS and ROI.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add campaign')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name}>{(p) => <Input {...p} {...f.bind('name')} />}</Field>
        <Field label={t('Platform')} error={errors.platform} hint={t('e.g. Telegram Ads, Google, influencer')}>{(p) => <Input {...p} {...f.bind('platform')} />}</Field>
        <Field label={t('Status')} error={errors.status}>{(p) => <Select {...p} {...f.bind('status')}>{CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}</Field>
        <Field label={t('Start')} error={errors.startOn}>{(p) => <Input {...p} type="date" {...f.bind('startOn')} />}</Field>
        <Field label={t('End')} error={errors.endOn}>{(p) => <Input {...p} type="date" {...f.bind('endOn')} />}</Field>
        <Field label={t('Budget (USD)')} error={errors.budgetUsd} hint={t('Total for the campaign')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('budgetUsd')} />}</Field>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function ProjectDialog({ open, onOpenChange, item }: { open: boolean; onOpenChange: (o: boolean) => void; item?: ContentProject | null }) {
  const EMPTY = { name: '', contentType: '', status: 'planned', startOn: '', dueOn: '', budgetUsd: '', notes: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? { name: item.name, contentType: item.contentType ?? '', status: item.status, startOn: item.startOn ?? '', dueOn: item.dueOn ?? '', budgetUsd: num(item.budgetUsd), notes: item.notes ?? '' } : EMPTY);
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => (item ? api.put(`/content-projects/${item.id}`, clean(v)) : api.post('/content-projects', clean(v))));
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={item ? t('Edit project') : t('Add content project')}
      description={t('Pick this project on expenses (editors, designers, creators…) to track its production cost against the budget.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add project')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name}>{(p) => <Input {...p} {...f.bind('name')} />}</Field>
        <Field label={t('Type')} error={errors.contentType} hint={t('e.g. Video, Design, Articles, UGC')}>{(p) => <Input {...p} {...f.bind('contentType')} />}</Field>
        <Field label={t('Status')} error={errors.status}>{(p) => <Select {...p} {...f.bind('status')}>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}</Field>
        <Field label={t('Start')} error={errors.startOn}>{(p) => <Input {...p} type="date" {...f.bind('startOn')} />}</Field>
        <Field label={t('Due')} error={errors.dueOn}>{(p) => <Input {...p} type="date" {...f.bind('dueOn')} />}</Field>
        <Field label={t('Budget (USD)')} error={errors.budgetUsd}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('budgetUsd')} />}</Field>
        <Field label={t('Notes')} className="sm:col-span-2" error={errors.notes}>{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
