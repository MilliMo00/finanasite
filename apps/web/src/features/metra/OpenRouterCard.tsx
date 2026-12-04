import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Scale } from 'lucide-react';
import { Alert, Badge, Button, Card, CardHeader, Dialog, Field, Input, Select, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { fieldErrors, formError, useFormState } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useAccounts, useFinanceMutation } from '@/features/finance/api';
import { useMe } from '@/features/auth/useAuth';

interface MarkupStats { customersPaid: string; cost: string; earned: string; markup: string | null }
export interface OpenRouterSummary {
  account: { id: string; name: string; balance: string; reconciledOn: string | null; reconciled: boolean } | null;
  avgDailyCost: string | null;
  daysLeft: number | null;
  thisMonth: MarkupStats;
  lastMonth: MarkupStats;
  allTime: MarkupStats;
  topups: Array<{ id: string; occurredOn: string; amount: string; from: string | null }>;
}

export const useOpenRouter = () => useQuery({ queryKey: ['metra-openrouter'], queryFn: () => api.get<OpenRouterSummary>('/metra/openrouter') });
const today = () => new Date().toISOString().slice(0, 10);
const N = (s: string | null | undefined) => Number(s ?? 0);
/** Warn when the balance runs out within this many days. */
const LOW_DAYS = 7;

function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(['metra-openrouter', 'accounts', 'overview', 'metra-analytics'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

function ReconcileDialog({ open, onOpenChange, current }: { open: boolean; onOpenChange: (o: boolean) => void; current: string | null }) {
  const refresh = useRefresh();
  const f = useFormState({ balance: '' });
  useEffect(() => { if (open) { f.setValues({ balance: '' }); save.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: { balance: string }) => api.post('/metra/openrouter/reconcile', v));
  const submit = () => save.mutate(f.values, { onSuccess: () => { void refresh(); onOpenChange(false); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('Balance in OpenRouter')}
      description={t('Open openrouter.ai → Credits and enter the amount shown there. From then on usage from METRA is deducted and your top-ups are added.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{t('Save')}</Button></>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <Alert>{formError(save.error)}</Alert>}
        <Field label={t('Balance now, USD')} required error={fieldErrors(save.error).balance} hint={current !== null ? t('Calculated now: {0}', { 0: formatMoney(current) }) : undefined}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0.00" autoFocus {...f.bind('balance')} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function TopupDialog({ open, onOpenChange, accountId }: { open: boolean; onOpenChange: (o: boolean) => void; accountId: string | null }) {
  const refresh = useRefresh();
  const accounts = (useAccounts().data ?? []).filter((a) => a.isActive && a.id !== accountId);
  const EMPTY = { occurredOn: today(), fromAccountId: '', amount: '', amountReceived: '' };
  const f = useFormState(EMPTY);
  useEffect(() => { if (open) { f.setValues({ ...EMPTY, fromAccountId: accounts[0]?.id ?? '' }); save.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const from = accounts.find((a) => a.id === f.values.fromAccountId);
  const save = useFinanceMutation((v: typeof EMPTY) => api.post('/metra/openrouter/topup', { ...v, amountReceived: v.amountReceived || null }));
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => { void refresh(); onOpenChange(false); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('Top up OpenRouter')}
      description={t('A top-up moves money to the OpenRouter balance. It is not an expense: the expense is the AI usage, deducted automatically.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{t('Top up')}</Button></>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('From account')} required error={errors.fromAccountId} className="sm:col-span-2">
          {(p) => <Select {...p} {...f.bind('fromAccountId')}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</Select>}
        </Field>
        <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={from && from.currency !== 'USD' ? t('Sent, {0}', { 0: from.currency }) : t('Amount, USD')} required error={errors.amount ?? errors.amountSent}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="50.00" {...f.bind('amount')} />}
        </Field>
        {from && from.currency !== 'USD' && (
          <Field label={t('Arrived in OpenRouter, USD')} required error={errors.amountReceived} className="sm:col-span-2">
            {(p) => <Input {...p} inputMode="decimal" {...f.bind('amountReceived')} />}
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function MarkupLine({ label, s }: { label: string; s: MarkupStats }) {
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[13px]">
      <div className="font-medium text-ink">{label}</div>
      <div className="text-right">{s.markup ? <Badge tone={N(s.markup) >= 2.85 ? 'positive' : 'warning'}>×{N(s.markup).toFixed(2)}</Badge> : <span className="text-ink-faint">—</span>}</div>
      <div className="col-span-2 text-ink-subtle">
        {t('Customers paid {0} · AI cost {1} · earned {2}', { 0: formatMoney(s.customersPaid), 1: formatMoney(s.cost), 2: formatMoney(s.earned) })}
      </div>
    </div>
  );
}

/** Plain-language: where the money goes and why the card shows what it shows. */
function HowItWorks() {
  const steps = [
    t('You put money on OpenRouter (for example 50 $) and press “Top up” here. That money is not spent yet: it moves from your account to OpenRouter.'),
    t('Every AI reply in a customer’s CRM costs us money at OpenRouter. METRA records that cost, and the hub deducts it from the balance every day. That is the real AI expense, and it lowers profit.'),
    t('For the same reply the customer pays from their METRA balance: the OpenRouter cost × the markup (target ×3). The difference is what we earn on AI.'),
    t('So the balance here = what you entered + top-ups − what the AI used. If it differs from the OpenRouter site, press “Enter balance” and type the number from the site.'),
  ];
  return (
    <details className="group rounded-lg bg-surface-muted/60 px-3 py-2 text-[13px]">
      <summary className="cursor-pointer select-none font-medium text-ink-muted marker:text-ink-faint">{t('How it works')}</summary>
      <ol className="mt-2 grid list-decimal gap-1.5 pl-5 text-ink-subtle">
        {steps.map((x) => <li key={x}>{x}</li>)}
      </ol>
    </details>
  );
}

/** OpenRouter prepaid balance: what is left, how long it lasts, what the CRM markup earned. */
export function OpenRouterCard({ className = '' }: { className?: string }) {
  const canWrite = useMe().data?.organization.role !== 'viewer';
  const q = useOpenRouter();
  const [dlg, setDlg] = useState<'reconcile' | 'topup' | null>(null);
  const s = q.data;
  const bal = s?.account ? N(s.account.balance) : null;
  const low = s?.daysLeft !== null && s?.daysLeft !== undefined && s.daysLeft <= LOW_DAYS;
  return (
    <Card className={`flex min-w-0 flex-col ${className}`}>
      <CardHeader title={t('OpenRouter balance')}
        tip={t('AI for CRM runs on OpenRouter. Balance = the amount you entered + top-ups − AI usage from METRA (provider cost). Customers pay the cost × markup.')} />
      {q.isPending ? <div className="p-5"><Skeleton className="h-20" /></div> : q.isError || !s ? <div className="p-5"><Alert>{t('Could not load the OpenRouter balance.')}</Alert></div> : (
        <div className="flex flex-1 flex-col gap-4 px-5 pb-5">
          {!s.account ? (
            <p className="text-[13px] text-ink-subtle">{t('Appears after the first METRA AI sync with CRM AI usage.')}</p>
          ) : (<>
            <div>
              {s.account.reconciled
                ? <div className={`text-[28px] font-semibold leading-tight tabular ${bal! < 0 ? 'text-negative' : ''}`}>{formatMoney(bal!)}</div>
                : <div className="text-[20px] font-semibold leading-tight text-ink-muted">{t('Balance not entered yet')}</div>}
              <div className="mt-0.5 text-[12.5px] text-ink-subtle">
                {s.avgDailyCost ? t('≈ {0} per day (last 7 days)', { 0: formatMoney(s.avgDailyCost) }) : t('No usage in the last 7 days')}
                {s.account.reconciled && s.daysLeft !== null && bal! > 0 && <> · <span className={low ? 'font-medium text-negative' : ''}>{t('enough for ~{0} days', { 0: s.daysLeft })}</span></>}
              </div>
            </div>
            {canWrite && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setDlg('topup')}><Plus className="size-4" />{t('Top up')}</Button>
                <Button size="sm" variant={s.account.reconciled ? 'ghost' : 'primary'} onClick={() => setDlg('reconcile')}><Scale className="size-4" />{t('Enter balance')}</Button>
              </div>
            )}
            {!s.account.reconciled && (
              <Alert tone="info">{t('Open openrouter.ai → Credits, see how much is left and enter it with “Enter balance”. From then on the card shows what is left, how many days it lasts and when to top up.')}</Alert>
            )}
            {s.account.reconciled && low && bal! > 0 && <Alert tone="warning">{t('Top up soon: the balance lasts about {0} more days.', { 0: s.daysLeft })}</Alert>}
            {s.account.reconciled && bal! <= 0 && <Alert tone="warning">{t('The calculated balance is at or below zero. Top up, or enter the real balance if it differs.')}</Alert>}
          </>)}
          <HowItWorks />
          <div className="grid gap-3 border-t border-border pt-4">
            <MarkupLine label={t('This month')} s={s.thisMonth} />
            <MarkupLine label={t('Last month')} s={s.lastMonth} />
            <MarkupLine label={t('All time')} s={s.allTime} />
          </div>
          {!!s.topups.length && (
            <div className="border-t border-border pt-3">
              <div className="mb-1.5 text-[12.5px] font-medium text-ink-muted">{t('Recent top-ups')}</div>
              <ul className="grid gap-1 text-[13px]">
                {s.topups.slice(0, 4).map((x) => (
                  <li key={x.id} className="flex justify-between gap-3"><span className="truncate text-ink-subtle">{formatDate(x.occurredOn)}{x.from ? ` · ${x.from}` : ''}</span><span className="font-medium tabular">+{formatMoney(x.amount)}</span></li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <ReconcileDialog open={dlg === 'reconcile'} onOpenChange={(o) => setDlg(o ? 'reconcile' : null)} current={s?.account?.balance ?? null} />
      <TopupDialog open={dlg === 'topup'} onOpenChange={(o) => setDlg(o ? 'topup' : null)} accountId={s?.account?.id ?? null} />
    </Card>
  );
}
