import { useEffect } from 'react';
import { CAMPAIGN_OUTCOMES, CAMPAIGN_STATUSES } from '@metra/shared';
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { useFinanceMutation } from '@/features/finance/api';
import { t } from '@/lib/i18n';
import type { Outcome, Strategy, StrategyResult } from './api';

/** Strategy statuses in marketing words (stored as the campaign statuses). */
export const STRATEGY_STATUS: Record<string, string> = {
  draft: 'In plans', active: 'Trying now', paused: 'On pause', completed: 'Tested', cancelled: 'Dropped',
};
export const OUTCOME: Record<Outcome, string> = { worked: 'Worked', did_not_work: 'Did not work', unclear: 'Not clear yet' };

const num = (v: number | null) => (v === null ? '' : String(v));

/** "Label — https://…" or a bare link per line. */
export const linksToText = (links: Strategy['links']) => links.map((l) => (l.label ? `${l.label} — ${l.url}` : l.url)).join('\n');
export function textToLinks(text: string) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/https?:\/\/\S+/i);
    if (!m) return { label: null, url: line };
    const label = (line.slice(0, m.index) + line.slice(m.index! + m[0].length)).replace(/^[\s—–:-]+|[\s—–:-]+$/g, '').trim();
    return { label: label || null, url: m[0] };
  });
}

export function StrategyDialog({ open, onOpenChange, item, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; item?: Strategy | null; onSaved?: (id: string) => void }) {
  const EMPTY = { name: '', platform: '', status: 'draft', startOn: '', endOn: '', budgetUsd: '', notes: '', links: '', outcome: '', conclusion: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? {
        name: item.name, platform: item.platform ?? '', status: item.status, startOn: item.startOn ?? '', endOn: item.endOn ?? '', budgetUsd: num(item.budgetUsd),
        notes: item.notes ?? '', links: linksToText(item.links), outcome: item.outcome ?? '', conclusion: item.conclusion ?? '',
      } : EMPTY);
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => {
    const body = { ...clean(v), links: textToLinks(v.links) };
    return item ? api.put<{ id: string }>(`/campaigns/${item.id}`, body) : api.post<{ id: string }>('/campaigns', body);
  });
  const errors = fieldErrors(save.error);
  const linkError = Object.entries(errors).find(([k]) => k.startsWith('links'))?.[1];
  const submit = () => save.mutate(f.values, { onSuccess: (r) => { onOpenChange(false); onSaved?.(r.id); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={item ? t('Edit strategy') : t('Add strategy')}
      description={t('Write down what you try. Pick this strategy on the expenses it costs, and note what it brought whenever you see it.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{item ? t('Save changes') : t('Add strategy')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name} hint={t('e.g. Ads in trading channels, TikTok creators, referral bonus')}>{(p) => <Input {...p} {...f.bind('name')} />}</Field>
        <Field label={t('Channel')} error={errors.platform} hint={t('Telegram, TikTok, YouTube, a partner…')}>{(p) => <Input {...p} {...f.bind('platform')} />}</Field>
        <Field label={t('Status')} error={errors.status}>{(p) => <Select {...p} {...f.bind('status')}>{CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{t(STRATEGY_STATUS[s]!)}</option>)}</Select>}</Field>
        <Field label={t('Start')} error={errors.startOn} hint={t('From this day the hub compares METRA sign-ups before and after')}>{(p) => <Input {...p} type="date" {...f.bind('startOn')} />}</Field>
        <Field label={t('End')} error={errors.endOn}>{(p) => <Input {...p} type="date" {...f.bind('endOn')} />}</Field>
        <Field label={t('Budget (USD)')} error={errors.budgetUsd} hint={t('What you plan to spend on it')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('budgetUsd')} />}</Field>
        <div className="hidden sm:block" />
        <Field label={t('The strategy')} className="sm:col-span-2" error={errors.notes} hint={t('What we do, for whom, what we expect')}>{(p) => <Textarea {...p} rows={5} {...f.bind('notes')} />}</Field>
        <Field label={t('Links')} className="sm:col-span-2" error={linkError} hint={t('One per line: where we buy it, the channel, the creative. "Name — https://…" or just the link.')}>{(p) => <Textarea {...p} rows={3} placeholder="Каналы для закупа — https://t.me/…" {...f.bind('links')} />}</Field>
        <Field label={t('Verdict')} error={errors.outcome}>{(p) => (
          <Select {...p} {...f.bind('outcome')}><option value="">{t('Not decided')}</option>{CAMPAIGN_OUTCOMES.map((o) => <option key={o} value={o}>{t(OUTCOME[o])}</option>)}</Select>
        )}</Field>
        <div className="hidden sm:block" />
        <Field label={t('What we learned')} className="sm:col-span-2" error={errors.conclusion}>{(p) => <Textarea {...p} rows={3} {...f.bind('conclusion')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function ResultDialog({ open, onOpenChange, strategyId, item }: { open: boolean; onOpenChange: (o: boolean) => void; strategyId: string; item?: StrategyResult | null }) {
  const EMPTY = { observedOn: todayISO(), audience: '', signups: '', paying: '', revenueUsd: '', note: '' };
  const f = useFormState(EMPTY);
  useEffect(() => {
    if (open) {
      f.setValues(item ? {
        observedOn: item.observedOn, audience: num(item.audience), signups: num(item.signups), paying: num(item.paying), revenueUsd: num(item.revenueUsd), note: item.note ?? '',
      } : { ...EMPTY, observedOn: todayISO() });
      save.reset();
    }
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof EMPTY) => (item
    ? api.put(`/campaigns/${strategyId}/results/${item.id}`, clean(v))
    : api.post(`/campaigns/${strategyId}/results`, clean(v))));
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={item ? t('Edit result') : t('Note a result')}
      description={t('What this strategy brought since the last note. Fill in only what you know: the effect often shows weeks later, so add a new note each time.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{t('Save')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Date')} required error={errors.observedOn}>{(p) => <Input {...p} type="date" {...f.bind('observedOn')} />}</Field>
        <Field label={t('Audience')} error={errors.audience} hint={t('Subscribers, views or clicks it brought')}>{(p) => <Input {...p} inputMode="numeric" {...f.bind('audience')} />}</Field>
        <Field label={t('Sign-ups')} error={errors.signups} hint={t('Registered in METRA because of it')}>{(p) => <Input {...p} inputMode="numeric" {...f.bind('signups')} />}</Field>
        <Field label={t('Started paying')} error={errors.paying}>{(p) => <Input {...p} inputMode="numeric" {...f.bind('paying')} />}</Field>
        <Field label={t('Money it brought (USD)')} error={errors.revenueUsd} hint={t('Top-ups from those people, if you know')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('revenueUsd')} />}</Field>
        <div className="hidden sm:block" />
        <Field label={t('Note')} className="sm:col-span-2" error={errors.note} hint={t('How it went: reactions, quality of the people, what to change')}>{(p) => <Textarea {...p} rows={3} {...f.bind('note')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
