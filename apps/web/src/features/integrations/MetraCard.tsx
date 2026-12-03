import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound, RefreshCw, Unplug } from 'lucide-react';
import { Alert, Button, ConfirmDialog, Dialog, Field, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { fieldErrors, formError, useFormState } from '@/lib/form';
import { formatDateTime } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useFinanceMutation } from '@/features/finance/api';

export interface MetraView {
  hasCredentials: boolean;
  settings: { syncFrom?: string; baseUrl?: string } | null;
  lastRun: { status: string; startedAt: string; finishedAt: string | null; stats: Record<string, number>; error: string | null } | null;
}
interface SyncResult { windows: number; topups: number; spendRows: number; aiRows: number; crmMissingDays: number }

const DEFAULT_URL = 'https://app.metra-ai.org';
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function ConnectDialog({ open, onOpenChange, view }: { open: boolean; onOpenChange: (o: boolean) => void; view: MetraView }) {
  const qc = useQueryClient();
  const EMPTY = { baseUrl: DEFAULT_URL, token: '', syncFrom: isoDaysAgo(90) };
  const f = useFormState(EMPTY);
  const connected = view.hasCredentials;
  useEffect(() => {
    if (open) {
      f.setValues({ ...EMPTY, baseUrl: view.settings?.baseUrl ?? DEFAULT_URL, syncFrom: view.settings?.syncFrom ?? EMPTY.syncFrom });
      save.reset();
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation(async (v: typeof EMPTY) => {
    await api.put('/integrations/metra_ai', v);
    await qc.invalidateQueries({ queryKey: ['integrations'] });
    return api.post<SyncResult>('/integrations/metra_ai/sync').catch(() => null);
  });
  const errors = fieldErrors(save.error);
  const submit = () => save.mutate(f.values, { onSuccess: () => { onOpenChange(false); void qc.invalidateQueries({ queryKey: ['integrations'] }); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={connected ? t('METRA AI settings') : t('Connect METRA AI')}
      description={t('The export token is issued by the METRA AI team. It is stored encrypted and never shown again.')}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{connected ? t('Save') : t('Connect and import')}</Button></>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }} autoComplete="off">
        {formError(save.error) && <Alert>{formError(save.error)}</Alert>}
        <Field label={t('METRA AI address')} required error={errors.baseUrl}>{(p) => <Input {...p} {...f.bind('baseUrl')} />}</Field>
        <Field label={t('Export token')} required={!connected} hint={connected ? t('Leave empty to keep the saved key.') : undefined} error={errors.token}>{(p) => (
          <Input {...p} type="password" autoComplete="new-password" placeholder={connected ? '••••••••' : ''} {...f.bind('token')} />
        )}</Field>
        <Field label={t('Import data from')} required error={errors.syncFrom}>{(p) => <Input {...p} type="date" {...f.bind('syncFrom')} />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function MetraActions({ view, canAdmin, canWrite }: { view: MetraView; canAdmin: boolean; canWrite: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const sync = useFinanceMutation(() => api.post<SyncResult>('/integrations/metra_ai/sync'));
  const off = useFinanceMutation(() => api.delete('/integrations/metra_ai'));
  const refresh = () => qc.invalidateQueries({ queryKey: ['integrations'] });
  const r = sync.data;
  const s = view.lastRun?.stats;
  return (
    <div className="space-y-3">
      {view.hasCredentials && s && !r && (
        <p className="text-[12.5px] text-ink-subtle">
          {t('Last check')}: {formatDateTime(view.lastRun!.startedAt)} · {t('top-ups {0}, spending rows {1}, AI rows {2}', { 0: s.topups ?? 0, 1: s.spendRows ?? 0, 2: s.aiRows ?? 0 })}
        </p>
      )}
      {r && (
        <Alert tone={r.crmMissingDays ? 'warning' : 'info'}>
          {t('Imported: top-ups {0}, spending rows {1}, AI rows {2}.', { 0: r.topups, 1: r.spendRows, 2: r.aiRows })}
          {r.crmMissingDays ? ` ${t('CRM data was unavailable; previous CRM numbers kept.')}` : ''}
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
      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title={t('Disconnect METRA AI?')}
        description={t('The saved token is deleted and synchronization stops. Data already imported stays.')}
        confirmLabel={t('Disconnect')} loading={off.isPending} error={formError(off.error)}
        onConfirm={() => off.mutate(undefined, { onSuccess: () => { setConfirmOff(false); void refresh(); } })} />
    </div>
  );
}
