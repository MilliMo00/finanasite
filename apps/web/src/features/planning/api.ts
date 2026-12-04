import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ForecastScenario } from '@metra/shared';
import { api } from '@/lib/api';
import { qs } from '@/features/finance/api';

export interface Recurring {
  id: string; name: string; amount: string; currency: string; categoryId: string | null; subcategoryId: string | null;
  departmentId: string | null; vendorId: string | null; billingInterval: string; customIntervalDays: number | null;
  startOn: string; nextPaymentOn: string | null; endOn: string | null; paymentMethod: string | null; status: 'active' | 'paused' | 'cancelled';
  notes: string | null; categoryName: string | null; departmentName: string | null; vendorName: string | null;
  monthlyAmount: string; monthlyUsd: number | null;
}
export interface RecurringList {
  items: Recurring[];
  summary: { activeCount: number; monthlyUsd: number; annualUsd: number; upcoming30Usd: number; upcoming30Count: number; byDepartment: Array<{ name: string; value: number }>; missingRates: string[] };
}
export interface Occurrence {
  id: string; recurringExpenseId: string; dueOn: string; amount: string; currency: string; status: 'expected' | 'paid' | 'skipped';
  expenseId: string | null; name: string; recurringStatus: string;
}

export interface Planned {
  id: string; description: string; amount: string; currency: string; categoryId: string | null; subcategoryId: string | null;
  departmentId: string | null; vendorId: string | null; campaignId: string | null; contentProjectId: string | null;
  dueOn: string; status: 'planned' | 'approved' | 'due' | 'paid' | 'cancelled'; expenseId: string | null; notes: string | null;
  categoryName: string | null; departmentName: string | null; vendorName: string | null; amountUsd: number | null; overdue: boolean;
}
export interface PlannedList {
  items: Planned[];
  summary: { openUsd: number; next30Usd: number; next90Usd: number; approvedUsd: number; overdueCount: number; missingRates: string[] };
}

export interface CalendarItem {
  kind: 'planned' | 'recurring'; id: string; name: string; dueOn: string; amount: string; currency: string;
  amountUsd: number | null; status: string; overdue: boolean;
}

export interface BudgetLine {
  departmentId: string | null; name: string; archived: boolean; budgetId: string | null; notes: string | null;
  budget: number | null; actual: number; committed: number; remaining: number | null; variance: number | null; variancePct: number | null; projected: number;
}
export interface BudgetMonth {
  month: string; lines: BudgetLine[];
  totals: { budget: number; actualBudgeted: number; actual: number; committed: number; overBudgetCount: number };
}

export type AssumptionKey =
  | 'revenueModel' | 'startingCustomers' | 'newCustomersPerMonth' | 'churnRatePct' | 'arpu' | 'baseMonthlyRevenue' | 'revenueGrowthPct'
  | 'feeRatePct' | 'aiCostPct' | 'marketingMonthly' | 'salariesMonthly' | 'otherCostsMonthly' | 'costGrowthPct' | 'includeRecurring' | 'includePlanned';
export type Assumptions = Record<AssumptionKey, number | boolean | string>;
export interface ForecastMonth {
  month: string; customers: number; revenue: number; fees: number; marketing: number; salaries: number; otherCosts: number; aiCost: number; bonuses: number;
  recurring: number; planned: number; costs: number; profit: number; cash: number;
}
export interface ScenarioResult {
  assumptions: Assumptions; defaults: Assumptions; overrides: Partial<Assumptions>; months: ForecastMonth[];
  summary: { revenue: number; costs: number; profit: number; endingCash: number; endingCustomers: number; lowestCash: number; lowestCashMonth: string | null; cashRunsOutIn: string | null };
}
export interface Forecast {
  today: string; horizon: number; startMonth: string;
  baseline: { profitShares: Array<{ name: string; pct: number; minRevenue: number | null }>; sources: Record<AssumptionKey, 'data' | 'default'>; historyMonths: number; historyFrom: string | null; startingCash: number; cashKnown: boolean };
  actuals: Array<{ month: string; revenue: number; costs: number; profit: number; partial: boolean }>;
  scenarios: Record<ForecastScenario, ScenarioResult>;
  warnings: string[];
}

export const useRecurring = () => useQuery({ queryKey: ['recurring'], queryFn: () => api.get<RecurringList>('/recurring') });
export const useOccurrences = (params: Record<string, string | undefined>) =>
  useQuery({ queryKey: ['recurring', 'occurrences', params], queryFn: () => api.get<Occurrence[]>(`/recurring/occurrences${qs(params)}`), placeholderData: keepPreviousData });
export const usePlanned = (params: Record<string, string | undefined>) =>
  useQuery({ queryKey: ['planned', params], queryFn: () => api.get<PlannedList>(`/planned${qs(params)}`), placeholderData: keepPreviousData });
export const useCalendar = (from: string, to: string) =>
  useQuery({ queryKey: ['calendar', from, to], queryFn: () => api.get<CalendarItem[]>(`/calendar${qs({ from, to })}`), placeholderData: keepPreviousData });
export const useBudgetMonth = (month: string) =>
  useQuery({ queryKey: ['budgets', month], queryFn: () => api.get<BudgetMonth>(`/budgets${qs({ month })}`), placeholderData: keepPreviousData });
export const useBudgetYear = (year: number) =>
  useQuery({ queryKey: ['budgets', 'year', year], queryFn: () => api.get<Array<{ month: string; budget: number | null; actual: number }>>(`/budgets/year?year=${year}`) });
export const useForecast = (horizon: number) =>
  useQuery({ queryKey: ['forecast', horizon], queryFn: () => api.get<Forecast>(`/forecast?horizon=${horizon}`), placeholderData: keepPreviousData });
