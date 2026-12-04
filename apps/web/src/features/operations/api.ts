import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { qs } from '@/features/finance/api';

type Named = { name: string; value: number };
export interface CostArea {
  period: { from: string; to: string; prevFrom: string; prevTo: string };
  spent: number; previous: number; changePct: number | null; expenseCount: number;
  monthly: Array<{ month: string; value: number }>;
  byCategory: Named[]; byVendor: Named[];
  recurring: Array<{ id: string; name: string; vendor: string | null; amount: string; currency: string; billingInterval: string; nextPaymentOn: string | null; monthlyUsd: number | null }>;
  recurringMonthlyUsd: number; recurringMissingRates: string[];
  upcoming: Array<{ kind: string; id: string; name: string; dueOn: string; amount: string; currency: string; amountUsd: number | null; overdue: boolean }>;
  upcomingUsd: number;
  monthBudget: { month: string; budget: number | null; actual: number; committed: number; remaining: number | null } | null;
}
export interface Campaign {
  id: string; name: string; platform: string | null; status: string; startOn: string | null; endOn: string | null; budgetUsd: number | null; notes: string | null;
  spend: number; acquired: number; paying: number; revenue: number; budgetUsedPct: number | null; cac: number | null; roas: number | null; roiPct: number | null;
}
export interface Marketing extends CostArea {
  campaigns: Campaign[];
  campaignTotals: { spend: number; revenue: number; acquired: number; roas: number | null; cac: number | null };
  byPlatform: Named[]; newCustomersBySource: Named[];
}
export interface ContentProject {
  id: string; name: string; contentType: string | null; status: string; startOn: string | null; dueOn: string | null; budgetUsd: number | null; notes: string | null;
  spent: number; planned: number; expenseCount: number; people: string | null; remaining: number | null; budgetUsedPct: number | null;
}
export interface Content extends CostArea { projects: ContentProject[] }
export interface Infrastructure extends CostArea { byProduct: Named[] }

export interface Employee {
  id: string; fullName: string; email: string | null; roleTitle: string | null; employmentType: string; departmentId: string | null; departmentName: string | null;
  compensationAmount: string | null; compensationCurrency: string; payInterval: string | null; profitSharePercent: string | null; profitShareMinMrr: string | null; startOn: string | null; endOn: string | null;
  status: 'active' | 'inactive'; notes: string | null; monthlyCostUsd: number | null; missingRate: boolean;
  paidInPeriod: number; paidYtd: number; paidTotal: number; lastPaidOn: string | null;
}
export interface Team {
  period: { from: string; to: string };
  items: Employee[];
  summary: {
    headcount: Record<string, number>; committedMonthlyUsd: number; withoutCompensation: number; missingRates: string[];
    paidInPeriod: number; unlinkedTeamSpend: number; byPayType: Array<{ type: string; name: string; value: number }>;
  };
}

export interface Partner {
  id: string; name: string; email: string | null; sharePercent: string; isActive: boolean; joinedOn: string | null; notes: string | null;
  contributedUsd: number; distributedUsd: number; pendingUsd: number;
}
export interface Contribution {
  id: string; partnerId: string; partnerName: string; occurredOn: string; amount: string; currency: string; fxRate: string; amountUsd: string;
  accountId: string | null; accountName: string | null; notes: string | null;
}
export interface DistributionCalc {
  period: { start: string; end: string; incomplete: boolean };
  profit: { revenue: string; fees: string; expenses: string; costs: string; profit: string };
  netProfit: string; retainedPercent: string; retained: string; retainedByPercent?: string; distributable: string; allocated?: string; unallocated: string; nothingToDistribute: boolean;
  allocations: Array<{ partnerId: string; partnerName: string; sharePercent: string; amount: string }>;
  computedAt: string;
}
export interface Distribution {
  id: string; periodStart: string; periodEnd: string; netProfitUsd: string; retainedPercent: string; retainedUsd: string; distributableUsd: string;
  calculation: DistributionCalc; status: 'draft' | 'approved' | 'paid' | 'cancelled'; paidOn: string | null; notes: string | null;
  allocations: Array<{ id: string; partnerId: string; partnerName: string; sharePercent: string; amountUsd: string; paidOn: string | null; accountId: string | null }>;
}
export interface Partners {
  partners: Partner[]; contributions: Contribution[]; distributions: Distribution[];
  summary: { activeShareTotal: number; allTimeProfitUsd: number; distributedUsd: number; retainedEarningsUsd: number; contributedUsd: number };
}

export const useMarketing = (p: { from?: string; to?: string }) =>
  useQuery({ queryKey: ['marketing', p], queryFn: () => api.get<Marketing>(`/marketing${qs(p)}`), placeholderData: keepPreviousData });
export const useContent = (p: { from?: string; to?: string }) =>
  useQuery({ queryKey: ['content', p], queryFn: () => api.get<Content>(`/content${qs(p)}`), placeholderData: keepPreviousData });
export const useInfrastructure = (p: { from?: string; to?: string }) =>
  useQuery({ queryKey: ['infrastructure', p], queryFn: () => api.get<Infrastructure>(`/infrastructure${qs(p)}`), placeholderData: keepPreviousData });
export const useTeam = (p: { from?: string; to?: string }) =>
  useQuery({ queryKey: ['team', p], queryFn: () => api.get<Team>(`/team${qs(p)}`), placeholderData: keepPreviousData });
export const usePartners = () => useQuery({ queryKey: ['partners'], queryFn: () => api.get<Partners>('/partners') });
export const useDistributionPreview = (p: { periodStart: string; periodEnd: string; retainedPercent: number; shares?: string } | null) =>
  useQuery({
    queryKey: ['partners', 'preview', p], enabled: !!p && !!p.periodStart && !!p.periodEnd && p.periodEnd >= p.periodStart,
    queryFn: () => api.get<DistributionCalc>(`/partners/distributions/preview${qs(p!)}`), retry: false,
  });
