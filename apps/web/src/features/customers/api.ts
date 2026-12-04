import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { qs, type Payment } from '@/features/finance/api';

export type Metric = { status: 'ok'; value: number; basis?: string } | { status: 'insufficient_data'; reason: string };

export interface CustomerRow {
  id: string; name: string; email: string | null; company: string | null; registeredOn: string | null; acquisitionSource: string | null;
  status: string; statusDerived: boolean; products: string[]; mrrUsd: number | null;
  lifetimeRevenueUsd: number; paymentsCount: number; firstPaymentOn: string | null; lastPaymentOn: string | null;
}
export interface CustomerList {
  items: CustomerRow[]; total: number; counts: Record<string, number>;
  totals: { lifetimeRevenueUsd: number; mrrUsd: number; avgRevenuePerPayingCustomer: number | null };
}
export interface Customer {
  id: string; name: string; email: string | null; company: string | null; registeredOn: string | null; status: string; statusDerived: boolean;
  acquisitionSource: string | null; campaignId: string | null; campaignName: string | null; convertedOn: string | null; churnedOn: string | null;
  notes: string | null; source: string; createdAt: string;
}
export interface Subscription {
  id: string; customerId: string; productId: string; productName: string | null; status: string; amount: string; currency: string;
  billingInterval: string; customIntervalDays: number | null; startedOn: string; trialEndsOn: string | null; currentPeriodEnd: string | null;
  cancelledOn: string | null; endedOn: string | null; notes: string | null;
  monthlyAmount: string; mrrUsd: number | null; paidFrom: string | null; endsOn: string | null; paying: boolean;
}
export interface CustomerDetail {
  customer: Customer;
  subscriptions: Subscription[];
  payments: Array<Payment & { productName: string | null }>;
  stats: { lifetimeRevenueUsd: number; paymentsCount: number; firstPaymentOn: string | null; lastPaymentOn: string | null; mrrUsd: number | null; customerSince: string | null };
}

export interface ProductRow {
  id: string; name: string; description: string | null; pricingModel: string; defaultPrice: string | null; currency: string;
  billingInterval: string | null; status: 'active' | 'archived'; color: string | null;
  revenue: number; fees: number; refunds: number; directCosts: number; contribution: number; marginPct: number | null;
  buyers: number; payments: number; activeSubscriptions: number; payingCustomers: number; mrrUsd: number | null;
}
export interface ProductList {
  items: ProductRow[];
  unassigned: { revenue: number; fees: number; contribution: number; payments: number; buyers: number } | null;
  totals: { revenue: number; contribution: number; mrrUsd: number };
}

export interface SaasMonth {
  month: string; partial: boolean; mrr: number; activeCustomers: number; newCustomers: number; reactivatedCustomers: number;
  churnedCustomers: number; startCustomers: number; startMrr: number; newMrr: number; churnedMrr: number;
  customerChurnPct: number | null; revenueChurnPct: number | null; arpu: number | null; marketingSpend: number;
}
export type SaasKpi = 'mrr' | 'arr' | 'mrrGrowth' | 'activeCustomers' | 'newCustomersThisMonth' | 'trials' | 'arpu'
  | 'customerChurn' | 'revenueChurn' | 'ltv' | 'cac' | 'ltvToCac' | 'paybackMonths';
export interface Saas {
  today: string; months: number; model: 'prepaid' | 'subscriptions'; kpis: Record<SaasKpi, Metric>; series: SaasMonth[];
  mrrByProduct: Array<{ productId: string; value: number }>; basisMonths: number;
}

export const useCustomers = (params: Record<string, string | number | undefined>) =>
  useQuery({ queryKey: ['customers', params], queryFn: () => api.get<CustomerList>(`/customers${qs(params)}`), placeholderData: keepPreviousData });
export const useCustomer = (id: string | undefined) =>
  useQuery({ queryKey: ['customers', 'detail', id], queryFn: () => api.get<CustomerDetail>(`/customers/${id}`), enabled: !!id });
export const useProducts = (params: Record<string, string | undefined>) =>
  useQuery({ queryKey: ['products', params], queryFn: () => api.get<ProductList>(`/products${qs(params)}`), placeholderData: keepPreviousData });
export const useSaas = (months: number) =>
  useQuery({ queryKey: ['saas', months], queryFn: () => api.get<Saas>(`/saas?months=${months}`), placeholderData: keepPreviousData });
