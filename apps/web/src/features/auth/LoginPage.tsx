import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Alert, Button, Field, Input, PageLoader } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { AuthShell } from './AuthShell';
import { useLogin, useMe, useSetupStatus } from './useAuth';
import { t } from '@/lib/i18n';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const status = useSetupStatus();
  const me = useMe();
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  if (status.isPending || me.isPending) return <PageLoader />;
  if (status.data?.needsSetup) return <Navigate to="/setup" replace />;
  if (me.data) return <Navigate to="/" replace />;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate(
      { email, password },
      { onSuccess: () => navigate((location.state as { from?: string } | null)?.from ?? '/', { replace: true }) },
    );
  };

  const error = login.error instanceof ApiError ? login.error.message : login.error ? t("Could not sign in") : null;

  return (
    <AuthShell title={t('Sign in')} subtitle={t('Welcome back to METRA Business Hub')}>
      <form onSubmit={onSubmit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label={t('Email')}>
          {(p) => <Input {...p} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label={t('Password')}>
          {(p) => (
            <Input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        <Button type="submit" className="w-full" loading={login.isPending}>
          {t('Sign in')}
        </Button>
      </form>
    </AuthShell>
  );
}
