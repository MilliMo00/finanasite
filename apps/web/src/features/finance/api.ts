import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface Category { id: string; kind: 'income' | 'expense'; parentId: string | null; name: string; color: string | null; isArchived: boolean; sortOrder: number }
export interface Asset { id: string; code: string; name: string; kind: 'fiat' | 'crypto'; decimals: number; isActive: boolean }
export interface Named { id: string; name: string }
export interface Reference {
  categories: Category[];
  departments: Array<Named & { isArchived: boolean }>;
  vendors: Named[];
  assets: Asset[];
  accounts: Array<Named & { currency: string; type: string; isActive: boolean; institution: string | null }>;
  products: Array<Named & { status: string }>;
  customers: Array<Named & { email: string | null }>;
  employees: Named[];
  campaigns: Named[];
  contentProjects: Named[];
}

export interface Account {
  id: string; name: string; type: string; currency: string; isActive: boolean; openingBalance: string; openingBalanceDate: string | null;
  network: string | null; walletAddress: string | null; institution: string | null; notes: string | null;
  balance: string; rate: string | null; balanceUsd: string | null;
}

interface Provenance { source: string; externalId: string | null; createdAt: string; updatedAt: string }

export interface Payment extends Provenance {
  id: string; kind: 'payment' | 'refund'; refundOfPaymentId: string | null; occurredOn: string;
  customerId: string | null; productId: string | null; subscriptionId: string | null; categoryId: string | null;
  description: string | null; amount: string; currency: string; fxRate: string; amountUsd: string; feeUsd: string;
  paymentMethod: string | null; status: string; accountId: string | null; transactionReference: string | null; notes: string | null;
  customerName?: string | null; productName?: string | null; categoryName?: string | null; accountName?: string | null; refundedAmount?: string;
}

export interface Expense extends Provenance {
  id: string; kind: 'payment' | 'refund'; occurredOn: string; description: string; amount: string; currency: string; fxRate: string; amountUsd: string;
  categoryId: string | null; subcategoryId: string | null; departmentId: string | null; vendorId: string | null; paymentMethod: string | null;
  status: string; responsiblePerson: string | null; employeeId: string | null; campaignId: string | null; contentProjectId: string | null; productId: string | null;
  receiptAttachmentId: string | null; accountId: string | null; notes: string | null;
  categoryName?: string | null; subcategoryName?: string | null; departmentName?: string | null; vendorName?: string | null; accountName?: string | null; receiptFileName?: string | null; productName?: string | null;
}

export interface Transfer {
  id: string; occurredOn: string; fromAccountId: string; toAccountId: string; amountSent: string; currencySent: string;
  amountReceived: string; currencyReceived: string; amountUsd: string; notes: string | null; fromAccountName: string; toAccountName: string;
}

export interface CryptoTx extends Provenance {
  id: string; transactionAt: string; assetCode: string; network: string | null; amountCrypto: string; exchangeRate: string;
  grossValueUsd: string; networkFeeCrypto: string; networkFeeUsd: string; provider: string | null; providerFeeUsd: string; netAmountUsd: string;
  walletAddress: string | null; txHash: string | null; customerId: string | null; productId: string | null; paymentId: string | null;
  accountId: string | null; paymentStatus: string; settlementStatus: string; notes: string | null;
  customerName?: string | null; productName?: string | null; accountName?: string | null;
}

export interface ExchangeRate { id: string; baseCode: string; quoteCode: string; rate: string; rateDate: string }

export interface ListResult<T, Totals> { items: T[]; total: number; totals: Totals; page?: number; pageSize?: number }

export const qs = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};

export const useReference = () => useQuery({ queryKey: ['reference'], queryFn: () => api.get<Reference>('/reference'), staleTime: 60_000 });
export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/accounts') });

export const useIncomeList = (params: Record<string, string | number | undefined>) =>
  useQuery({
    queryKey: ['income', params],
    queryFn: () => api.get<ListResult<Payment, { revenueUsd: string; feesUsd: string; pendingUsd: string }>>(`/income${qs(params)}`),
    placeholderData: keepPreviousData,
  });

export const useExpenseList = (params: Record<string, string | number | undefined>) =>
  useQuery({
    queryKey: ['expenses', params],
    queryFn: () => api.get<ListResult<Expense, { paidUsd: string; pendingUsd: string }>>(`/expenses${qs(params)}`),
    placeholderData: keepPreviousData,
  });

export const useTransfers = () => useQuery({ queryKey: ['transfers'], queryFn: () => api.get<Transfer[]>('/transfers?pageSize=200') });
export const useCryptoList = () =>
  useQuery({ queryKey: ['crypto'], queryFn: () => api.get<ListResult<CryptoTx, { grossUsd: string; feesUsd: string; netUsd: string }>>('/crypto?pageSize=200') });
export const useRates = () => useQuery({ queryKey: ['exchange-rates'], queryFn: () => api.get<ExchangeRate[]>('/exchange-rates') });

/** Every money mutation can change balances, totals and the dashboard — refresh them all. */
const FINANCE_KEYS = [
  'income', 'expenses', 'accounts', 'transfers', 'crypto', 'overview', 'reference', 'exchange-rates', 'audit-logs',
  'recurring', 'planned', 'calendar', 'budgets', 'forecast', 'customers', 'products', 'saas',
  'marketing', 'content', 'infrastructure', 'team', 'partners', 'reports', 'alerts',
];

export function useFinanceMutation<TVars, TResult = unknown>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(FINANCE_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}
