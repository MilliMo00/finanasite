import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { Alert, Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Spinner, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { TabPanel, Tabs } from '@/components/ui';
import { CategoriesSettings, CurrenciesSettings, DepartmentsVendorsSettings } from '@/features/settings/ReferenceSettings';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { t, enumLabel } from '@/lib/i18n';

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  userName: string | null;
}

export function SettingsPage() {
  const { data: me } = useMe();
  const isAdmin = me?.organization.role === 'owner' || me?.organization.role === 'admin';
  const canWrite = me?.organization.role !== 'viewer';
  const [tab, setTab] = useState('general');
  const tabs = [
    { value: 'general', label: t('General') },
    ...(canWrite ? [{ value: 'categories', label: t('Categories') }, { value: 'departments', label: t('Departments & vendors') }] : []),
    { value: 'currencies', label: t('Currencies') },
    ...(isAdmin ? [{ value: 'audit', label: t('Audit history') }] : []),
  ];

  return (
    <>
      <PageHeader title={t('Settings')} description={t('Your profile, organization, categories, currencies and audit history.')} />
      <Tabs value={tab} onValueChange={setTab} tabs={tabs}>
      <TabPanel value="categories"><CategoriesSettings /></TabPanel>
      <TabPanel value="departments"><DepartmentsVendorsSettings /></TabPanel>
      <TabPanel value="currencies"><CurrenciesSettings isAdmin={isAdmin} /></TabPanel>
      <TabPanel value="audit"><AuditLogCard /></TabPanel>
      <TabPanel value="general">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('Profile & organization')} />
          <CardBody>
            <dl className="grid grid-cols-[140px_1fr] gap-y-3 text-[13.5px]">
              <dt className="text-ink-subtle">{t('Name')}</dt><dd className="font-medium">{me?.user.fullName}</dd>
              <dt className="text-ink-subtle">{t('Email')}</dt><dd className="font-medium">{me?.user.email}</dd>
              <dt className="text-ink-subtle">{t('Role')}</dt><dd><Badge tone="brand">{enumLabel(me?.organization.role ?? '')}</Badge></dd>
              <dt className="text-ink-subtle">{t('Organization')}</dt><dd className="font-medium">{me?.organization.name}</dd>
              <dt className="text-ink-subtle">{t('Reporting currency')}</dt><dd className="font-medium">{me?.organization.reportingCurrency}</dd>
              <dt className="text-ink-subtle">{t('Interface language')}</dt><dd><LanguageSwitch /></dd>
            </dl>
          </CardBody>
        </Card>
        <ChangePasswordCard />
      </div>
      </TabPanel>
      </Tabs>
    </>
  );
}

function ChangePasswordCard() {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const m = useMutation({
    mutationFn: () => api.post('/auth/password', { currentPassword, newPassword }),
    onSuccess: () => { setCurrent(''); setNew(''); },
  });
  const err = m.error instanceof ApiError ? m.error : null;
  const onSubmit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };

  return (
    <Card>
      <CardHeader title={t('Change password')} description={t('Other devices will be signed out.')} />
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-4">
          {err && !err.details && <Alert>{err.message}</Alert>}
          {m.isSuccess && <Alert tone="info">{t('Password updated.')}</Alert>}
          <Field label={t('Current password')}>
            {(p) => <Input {...p} type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} />}
          </Field>
          <Field label={t('New password')} hint={t('At least 10 characters.')} error={err?.details?.newPassword}>
            {(p) => <Input {...p} type="password" required minLength={10} autoComplete="new-password" value={newPassword} onChange={(e) => setNew(e.target.value)} />}
          </Field>
          <Button type="submit" loading={m.isPending}>{t('Update password')}</Button>
        </form>
      </CardBody>
    </Card>
  );
}

function AuditLogCard() {
  const q = useQuery({ queryKey: ['audit-logs'], queryFn: () => api.get<AuditRow[]>('/audit-logs?limit=50') });
  return (
    <Card>
      <CardHeader
        title={t('Audit history')}
        description={t('Every change, sign-in and import is recorded here and can\'t be edited or deleted.')}
      />
      {q.isPending ? (
        <div className="flex justify-center p-8"><Spinner /></div>
      ) : !q.data?.length ? (
        <EmptyState title={t('No activity yet')} />
      ) : (
        <Table>
          <THead>
            <tr><Th>{t('When')}</Th><Th>{t('User')}</Th><Th>{t('Action')}</Th><Th>{t('Record')}</Th></tr>
          </THead>
          <TBody>
            {q.data.map((r) => (
              <Tr key={r.id}>
                <Td className="whitespace-nowrap text-ink-muted">{formatDateTime(r.createdAt)}</Td>
                <Td>{r.userName ?? '—'}</Td>
                <Td>
                  <Badge tone={r.action === 'delete' ? 'negative' : r.action === 'create' ? 'positive' : 'neutral'}>
                    {enumLabel(r.action)}
                  </Badge>
                  {r.metadata?.success === false && <Badge tone="negative" className="ml-1">{t('Failed')}</Badge>}
                </Td>
                <Td className="text-ink-muted">{enumLabel(r.entityType)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  );
}
