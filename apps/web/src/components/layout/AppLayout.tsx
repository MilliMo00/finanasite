import { Navigate, Outlet, useLocation } from 'react-router';
import { useMe, useSetupStatus } from '@/features/auth/useAuth';
import { PageLoader } from '@/components/ui';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

/** Authenticated shell: redirects to setup/login when needed. */
export function AppLayout() {
  const location = useLocation();
  const status = useSetupStatus();
  const me = useMe();

  if (status.isPending || me.isPending) return <PageLoader />;
  if (status.data?.needsSetup) return <Navigate to="/setup" replace />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;

  return (
    <div className="min-h-dvh">
      <Sidebar />
      <div className="lg:pl-60 print:pl-0">
        <Topbar />
        <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
