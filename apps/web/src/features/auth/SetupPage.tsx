import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { Alert, Button, Field, Input, PageLoader } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { AuthShell } from './AuthShell';
import { useSetup, useSetupStatus } from './useAuth';
import { t } from '@/lib/i18n';

/** First-run: create the organization and its owner account. Only available while no users exist. */
export function SetupPage() {
  const navigate = useNavigate();
  const status = useSetupStatus();
  const setup = useSetup();
  const [form, setForm] = useState({ organizationName: 'METRA AI', fullName: '', email: '', password: '' });

  if (status.isPending) return <PageLoader />;
  if (!status.data?.needsSetup) return <Navigate to="/login" replace />;

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const err = setup.error instanceof ApiError ? setup.error : null;
  const fe = err?.details ?? {};

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setup.mutate(form, { onSuccess: () => navigate('/', { replace: true }) });
  };

  return (
    <AuthShell title={t('Set up Business Hub')} subtitle={t('Create your organization and owner account. This is done only once.')}>
      <form onSubmit={onSubmit} className="space-y-4">
        {err && !err.details && <Alert>{err.message}</Alert>}
        <Field label={t('Organization name')} error={fe.organizationName}>
          {(p) => <Input {...p} required value={form.organizationName} onChange={set('organizationName')} />}
        </Field>
        <Field label={t('Your full name')} error={fe.fullName}>
          {(p) => <Input {...p} required autoComplete="name" value={form.fullName} onChange={set('fullName')} />}
        </Field>
        <Field label={t('Email')} error={fe.email}>
          {(p) => <Input {...p} type="email" required autoComplete="email" value={form.email} onChange={set('email')} />}
        </Field>
        <Field label={t('Password')} error={fe.password} hint={t('At least 10 characters.')}>
          {(p) => <Input {...p} type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={set('password')} />}
        </Field>
        <Button type="submit" className="w-full" loading={setup.isPending}>
          {t('Create organization')}
        </Button>
      </form>
    </AuthShell>
  );
}
