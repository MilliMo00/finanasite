import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, RefreshCw, Unplug } from 'lucide-react';
import { Alert, Button, ConfirmDialog, Dialog, Field, Input, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { fieldErrors, formError, useFormState } from '@/lib/form';
import { formatDateTime } from '@/lib/format';
import { t, count } from '@/lib/i18n';
import { useFinanceMutation } from '@/features/finance/api';

export interface TribitView {
  status: 'not_connected' | 'connected' | 'sync_error';
  hasCredentials: boolean;
  settings: { syncFrom: string; includeTest: boolean; webhookUrl: string } | null;
  lastRun: { status: string; startedAt: string; finishedAt: string | null; stats: Record<string, number>; error: string | null } | null;
}
interface SyncResult { seen: number; created: number; updated: number; unchanged: number; removed: number; skipped: number; errors: number; errorMessages: string[] }

const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function ConnectDialog({ open, onOpenChange, view }: { open: boolean; onOpenChange: (o: boolean) => void; view: TribitView }) {
  const qc = useQueryClient();
  const EMPTY = { apiKey: '', shopId: '', secretKey: '', syncFrom: isoDaysAgo(90), includeTest: 'false' };
  const f = useFormState(EMPTY);
  const connected = view.hasCredentials;
  useEffect(() => {
    if (open) {
      f.setValues({ ...EMPTY, syncFrom: view.settings?.syncFrom ?? EMPTY.syncFrom, includeTest: String(view.settings?.includeTest ?? false) });
      save.reset();
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation(async (v: typeof EMPTY) => {
    await api.put('/integrations/tribit', { ...v, includeTest: v.includeTest === 'true' });
    await qc.invalidateQueries({ queryKey: ['integrations'] });
    // First import right away, so the user sees the result.
    return api.post<SyncResult>('/integrations/tribit/sync').catch(() => null);
  });
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => { onOpenChange(false); void qc.invalidateQueries({ queryKey: ['integrations'] }); } });
  const keyHint = connected ? t('Leave empty to keep the saved key.') : undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={connected ? t('TriBit settings') : t('Connect TriBit')}
      description={t('Keys are on the project page in TriBit: My projects → project → Keys. They are stored encrypted and never shown again.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{connected ? t('Save') : t('Connect and import')}</Button></>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }} autoComplete="off">
        {formError(save.error) && <Alert>{formError(save.error)}</Alert>}
        <Field label="API KEY" required={!connected} hint={keyHint} error={errors.apiKey}>{(p) => <Input {...p} type="password" autoComplete="new-password" placeholder={connected ? '••••••••' : ''} {...f.bind('apiKey')} />}</Field>
        <Field label="SHOP ID" required={!connected} hint={keyHint} error={errors.shopId}>{(p) => <Input {...p} autoComplete="off" placeholder={connected ? '••••••••' : ''} {...f.bind('shopId')} />}</Field>
        <Field label="SECRET KEY" required={!connected} hint={keyHint ?? t('Used to check that notifications really come from TriBit.')} error={errors.secretKey}>{(p) => <Input {...p} type="password" autoComplete="new-password" placeholder={connected ? '••••••••' : ''} {...f.bind('secretKey')} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Import payments from')} required error={errors.syncFrom} hint={t('Earlier invoices are not imported.')}>{(p) => <Input {...p} type="date" {...f.bind('syncFrom')} />}</Field>
          <Field label={t('Test-mode invoices')} error={errors.includeTest} hint={t('Test invoices are not real money.')}>{(p) => (
            <Select {...p} {...f.bind('includeTest')}><option value="false">{t('Skip')}</option><option value="true">{t('Import (for checking only)')}</option></Select>
          )}</Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function TribitActions({ view, canAdmin, canWrite }: { view: TribitView; canAdmin: boolean; canWrite: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [copied, setCopied] = useState(false);
  const sync = useFinanceMutation(() => api.post<SyncResult>('/integrations/tribit/sync'));
  const off = useFinanceMutation(() => api.delete('/integrations/tribit'));
  const refresh = () => qc.invalidateQueries({ queryKey: ['integrations'] });
  const r = sync.data;
  const s = view.lastRun?.stats;

  return (
    <div className="space-y-3">
      {view.hasCredentials && view.settings && (
        <div className="rounded-lg border border-border px-3 py-2.5 text-[12.5px]">
          <div className="mb-1 font-medium text-ink">{t('Notification URL for TriBit')}</div>
          <div className="mb-1.5 text-ink-subtle">{t('Paste it in TriBit: project → settings → Integration & API → notification URL (JSON).')}</div>
          <Alert tone="warning">{t('Not for the METRA AI project: its notification URL credits customer balances in METRA. Replacing it stops top-ups from arriving. For that project the check every 10 minutes is enough.')}</Alert>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-surface-muted px-2 py-1 text-[12px]">{view.settings.webhookUrl}</code>
            <Button size="sm" variant="secondary" onClick={() => { void navigator.clipboard.writeText(view.settings!.webhookUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? t('Copied') : t('Copy')}
            </Button>
          </div>
        </div>
      )}
      {view.hasCredentials && s && !r && (
        <p className="text-[12.5px] text-ink-subtle">
          {t('Last check')}: {formatDateTime(view.lastRun!.startedAt)} · {t('new {0}, updated {1}, skipped {2}', { 0: s.created ?? 0, 1: s.updated ?? 0, 2: s.skipped ?? 0 })}
          {view.settings?.syncFrom ? ` · ${t('from {0}', { 0: view.settings.syncFrom })}` : ''}
        </p>
      )}
      {r && (
        <Alert tone={r.errors ? 'warning' : 'info'}>
          {t('Checked {0}: new {1}, updated {2}, unchanged {3}, removed {4}, skipped {5}.', { 0: count(r.seen, 'invoice', 'invoices'), 1: r.created, 2: r.updated, 3: r.unchanged, 4: r.removed ?? 0, 5: r.skipped })}
          {r.errors ? ` ${t('Errors: {0}', { 0: r.errors })} — ${r.errorMessages[0]}` : ''}
        </Alert>
      )}
      {sync.error && <Alert>{formError(sync.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        {canAdmin && (
          <Button size="sm" variant={view.hasCredentials ? 'secondary' : 'primary'} onClick={() => setOpen(true)}>
            <KeyRound className="size-4" />{view.hasCredentials ? t('Settings') : t('Connect')}
          </Button>
        )}
        {view.hasCredentials && canWrite && (
          <Button size="sm" variant="secondary" loading={sync.isPending} onClick={() => sync.mutate(undefined, { onSettled: refresh })}>
            <RefreshCw className="size-4" />{t('Sync now')}
          </Button>
        )}
        {view.hasCredentials && canAdmin && (
          <Button size="sm" variant="ghost" onClick={() => setConfirmOff(true)}><Unplug className="size-4" />{t('Disconnect')}</Button>
        )}
      </div>
      <ConnectDialog open={open} onOpenChange={setOpen} view={view} />
      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title={t('Disconnect TriBit?')}
        description={t('The saved keys are deleted and synchronization stops. Payments already imported stay.')}
        confirmLabel={t('Disconnect')} loading={off.isPending} error={formError(off.error)}
        onConfirm={() => off.mutate(undefined, { onSuccess: () => { setConfirmOff(false); void refresh(); } })} />
    </div>
  );
}
