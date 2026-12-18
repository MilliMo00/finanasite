import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { PeriodValue } from '@/components/ui';
import { api } from '@/lib/api';
import { qs } from '@/features/finance/api';

export interface SignupNumbers {
  signups: number; deposited: number; activeDeposited: number; activeWithoutDeposit: number;
  conversionPct: string | null; activePct: string | null; retainedPct: string | null;
}
export interface TrafficNumbers {
  clicks: number; subscriptions: number; unsubscribes: number; netSubscriptions: number; botStarts: number;
  registrations: number; firstDeposits: number; redeposits: number; fdRevenue: string; rdRevenue: string; teamRevenue: string;
  rates: { subscribePerClickPct: string | null; unsubscribePct: string | null; fdPerRegistrationPct: string | null; redepositsPerFd: string | null; revenuePerFd: string | null };
}
export interface TrafficEarned { total: string; charges: number; payingUsersMax: number }
export interface Metrics {
  period: { from: string; to: string }; previousPeriod: { from: string; to: string }; today: string;
  available: { signups: boolean; signupsFrom: string | null; signupsTo: string | null; signupsCheckedAt: string | null; traffic: boolean; trafficFrom: string | null; trafficTo: string | null; trafficBillingFrom: string };
  signups: {
    current: SignupNumbers; previous: SignupNumbers;
    firstPayments: { current: { users: number; firstTopups: string }; previous: { users: number; firstTopups: string } };
    daily: Array<{ day: string; signups: number; deposited: number }>;
    cohorts: Array<SignupNumbers & { month: string; partial: boolean }>;
  };
  traffic: {
    current: TrafficNumbers; previous: TrafficNumbers;
    metraEarns: { current: TrafficEarned; previous: TrafficEarned };
    daily: Array<{ day: string; clicks: number; subscriptions: number; registrations: number; firstDeposits: number }>;
    byMonth: Array<TrafficNumbers & { month: string; partial: boolean; metraEarned: string }>;
  };
}

export const useMetrics = (period: PeriodValue) => useQuery({
  queryKey: ['metrics', period],
  queryFn: () => api.get<Metrics>(`/metrics${qs({ preset: period.preset, from: period.from, to: period.to })}`),
  enabled: period.preset !== 'custom' || (!!period.from && !!period.to),
  placeholderData: keepPreviousData,
});

export type Outcome = 'worked' | 'did_not_work' | 'unclear';
export interface Strategy {
  id: string; name: string; platform: string | null; status: string; startOn: string | null; endOn: string | null; budgetUsd: number | null; notes: string | null;
  links: Array<{ label: string | null; url: string }>; outcome: Outcome | null; conclusion: string | null; createdAt: string;
  spend: number; expenseCount: number; budgetUsedPct: number | null;
  results: { count: number; audience: number | null; signups: number | null; paying: number | null; revenue: number | null; lastOn: string | null };
  costPerSignup: number | null; costPerPaying: number | null;
  background: { days: number; signupsBefore: number; signupsAfter: number; firstPaymentsBefore: number; firstPaymentsAfter: number } | null;
}
export interface StrategyResult { id: string; observedOn: string; audience: number | null; signups: number | null; paying: number | null; revenueUsd: number | null; note: string | null }
export interface StrategyDetail extends Strategy {
  resultLog: StrategyResult[];
  expenses: Array<{ id: string; occurredOn: string; description: string | null; vendor: string | null; amountUsd: number }>;
  weeklySignups: Array<{ week: string; signups: number; deposited: number }>;
}

export const useStrategy = (id: string | null) => useQuery({
  queryKey: ['marketing', 'strategy', id],
  queryFn: () => api.get<StrategyDetail>(`/campaigns/${id}`),
  enabled: !!id,
});
