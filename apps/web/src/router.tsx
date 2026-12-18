import { lazy, Suspense, type ComponentType } from 'react';
import { createBrowserRouter } from 'react-router';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageLoader } from '@/components/ui';
import { LoginPage } from '@/features/auth/LoginPage';
import { SetupPage } from '@/features/auth/SetupPage';
import { ALL_MODULES } from '@/lib/navigation';
import { ModulePlaceholder } from '@/pages/ModulePlaceholder';
import { NotFound } from '@/pages/NotFound';

const page = <T extends Record<string, ComponentType>>(load: () => Promise<T>, name: keyof T) =>
  lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));

/** Implemented module pages (code-split); every other module renders its phase placeholder. */
const IMPLEMENTED: Record<string, ComponentType> = {
  '/': page(() => import('@/features/overview/OverviewPage'), 'OverviewPage'),
  '/fintable': page(() => import('@/features/overview/FinTablePage'), 'FinTablePage'),
  '/assistant': page(() => import('@/features/assistant/AssistantPage'), 'AssistantPage'),
  '/finance': page(() => import('@/features/finance/FinancePage'), 'FinancePage'),
  '/income': page(() => import('@/features/finance/IncomePage'), 'IncomePage'),
  '/expenses': page(() => import('@/features/finance/ExpensesPage'), 'ExpensesPage'),
  '/recurring': page(() => import('@/features/planning/RecurringPage'), 'RecurringPage'),
  '/planned': page(() => import('@/features/planning/PlannedPage'), 'PlannedPage'),
  '/budgets': page(() => import('@/features/planning/BudgetsPage'), 'BudgetsPage'),
  '/forecast': page(() => import('@/features/planning/ForecastPage'), 'ForecastPage'),
  '/customers': page(() => import('@/features/customers/CustomersPage'), 'CustomersPage'),
  '/products': page(() => import('@/features/customers/ProductsPage'), 'ProductsPage'),
  '/saas': page(() => import('@/features/customers/SaasPage'), 'SaasPage'),
  '/metra': page(() => import('@/features/metra/MetraPage'), 'MetraPage'),
  '/marketing': page(() => import('@/features/growth/MarketingPage'), 'MarketingPage'),
  '/metrics': page(() => import('@/features/growth/MetricsPage'), 'MetricsPage'),
  '/content': page(() => import('@/features/operations/AreaPages'), 'ContentPage'),
  '/infrastructure': page(() => import('@/features/operations/AreaPages'), 'InfrastructurePage'),
  '/team': page(() => import('@/features/operations/TeamPage'), 'TeamPage'),
  '/partners': page(() => import('@/features/operations/PartnersPage'), 'PartnersPage'),
  '/reports': page(() => import('@/features/reports/ReportsPage'), 'ReportsPage'),
  '/integrations': page(() => import('@/pages/IntegrationsPage'), 'IntegrationsPage'),
  '/settings': page(() => import('@/pages/SettingsPage'), 'SettingsPage'),
};

const CustomerDetailPage = page(() => import('@/features/customers/CustomerDetailPage'), 'CustomerDetailPage');

const withSuspense = (Page: ComponentType) => (
  <Suspense fallback={<PageLoader />}>
    <Page />
  </Suspense>
);

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/setup', element: <SetupPage /> },
  {
    element: <AppLayout />,
    children: [
      ...ALL_MODULES.map((m) => {
        const element = withSuspense(IMPLEMENTED[m.path] ?? ModulePlaceholder);
        return m.path === '/' ? { index: true, element } : { path: m.path.slice(1), element };
      }),
      { path: 'customers/:id', element: withSuspense(CustomerDetailPage) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
