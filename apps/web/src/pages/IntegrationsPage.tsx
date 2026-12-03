import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, FileQuestion, Plug } from 'lucide-react';
import { Alert, Badge, Card, PageHeader, PageLoader, StatusBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useMe } from '@/features/auth/useAuth';
import { TribitActions, type TribitView } from '@/features/integrations/TribitCard';
import { MetraActions } from '@/features/integrations/MetraCard';

interface IntegrationView {
  id: string;
  provider: string;
  displayName: string;
  description: string;
  capabilities: string[];
  implemented: boolean;
  status: 'not_connected' | 'connected' | 'sync_error';
  connectedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  hasCredentials: boolean;
  settings: (TribitView['settings'] & { baseUrl?: string }) | null;
  lastRun: TribitView['lastRun'];
}

const STATUS_LABEL = { not_connected: t("Not Connected"), connected: t('Connected'), sync_error: t("Synchronization Error") };

export function IntegrationsPage() {
  const q = useQuery({ queryKey: ['integrations'], queryFn: () => api.get<IntegrationView[]>('/integrations') });
  const { data: me } = useMe();
  const role = me?.organization.role;
  const canAdmin = role === 'owner' || role === 'admin';
  const canWrite = role !== 'viewer';

  return (
    <>
      <PageHeader
        title={t('Integrations')}
        description={t('Connectors for external systems. Business Hub works fully without them — all data can be entered manually or imported from CSV.')}
      />
      {q.isPending ? (
        <PageLoader />
      ) : q.isError ? (
        <Alert>{t('Could not load integrations.')}</Alert>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {q.data.map((i) => (
            <Card key={i.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-surface-muted p-2 text-ink-muted">
                    <Plug className="size-5" />
                  </div>
                  <div>
                    <h3 className="text-[15px] font-semibold">{i.displayName}</h3>
                    <p className="text-[13px] text-ink-subtle">{t(i.description)}</p>
                  </div>
                </div>
                <StatusBadge status={i.status} label={STATUS_LABEL[i.status]} />
              </div>

              <ul className="mt-4 space-y-1.5">
                {i.capabilities.map((c) => (
                  <li key={c} className="flex items-center gap-2 text-[13px] text-ink-muted">
                    <CheckCircle2 className="size-3.5 text-ink-faint" /> {t(c)}
                  </li>
                ))}
              </ul>

              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 text-[13px]">
                <div>
                  <dt className="text-ink-subtle">{t('Last synchronized')}</dt>
                  <dd className="font-medium">{i.lastSyncedAt ? formatDateTime(i.lastSyncedAt) : t('Never')}</dd>
                </div>
                <div>
                  <dt className="text-ink-subtle">{t('Connected since')}</dt>
                  <dd className="font-medium">{i.connectedAt ? formatDateTime(i.connectedAt) : '—'}</dd>
                </div>
              </dl>
              {i.lastError && <div className="mt-3"><Alert>{i.lastError}</Alert></div>}

              <div className="mt-auto pt-4">
                {i.implemented && i.provider === 'tribit' && <TribitActions view={i} canAdmin={canAdmin} canWrite={canWrite} />}
                {i.implemented && i.provider === 'metra_ai' && <MetraActions view={i} canAdmin={canAdmin} canWrite={canWrite} />}
                {!i.implemented && (
                  <div className="flex items-start gap-2 rounded-lg bg-surface-muted px-3 py-2.5 text-[12.5px] text-ink-muted">
                    <FileQuestion className="mt-0.5 size-4 shrink-0" />
                    <span>
                      <Badge tone="neutral" className="mr-1"><Clock className="size-3" /> {t('Awaiting API documentation')}</Badge>
                      {t('This connector will be built from the official API documentation once it and credentials are available.')}
                    </span>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
