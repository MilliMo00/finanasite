import { z } from 'zod';
import {
  ACCOUNT_TYPES, ASSET_KINDS, CATEGORY_KINDS, CRYPTO_PAYMENT_STATUSES, EXPENSE_STATUSES, PAYMENT_METHODS,
  PAYMENT_STATUSES, SETTLEMENT_STATUSES, CUSTOMER_STATUSES,
} from '../enums';
import { currencyCode, decimalString, isoDate, optionalText, positiveDecimalString } from './common';

const optUuid = z.string().uuid().optional().nullable();
const optRate = positiveDecimalString.optional().nullable();
const nonZero = positiveDecimalString.refine((v) => Number(v) > 0, 'Must be greater than 0');

export const paymentInputSchema = z.object({
  occurredOn: isoDate,
  customerId: optUuid,
  productId: optUuid,
  subscriptionId: optUuid,
  categoryId: optUuid,
  description: optionalText(500),
  amount: nonZero,
  currency: currencyCode.default('USD'),
  /** USD per 1 unit of `currency`. Looked up from exchange rates when omitted. */
  fxRate: optRate,
  feeUsd: positiveDecimalString.optional().nullable(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
  status: z.enum(PAYMENT_STATUSES).default('completed'),
  accountId: optUuid,
  transactionReference: optionalText(200),
  notes: optionalText(),
});
export type PaymentInput = z.input<typeof paymentInputSchema>;

export const refundInputSchema = z.object({
  occurredOn: isoDate,
  amount: nonZero,
  fxRate: optRate,
  accountId: optUuid,
  notes: optionalText(),
});
export type RefundInput = z.input<typeof refundInputSchema>;

export const expenseInputSchema = z.object({
  kind: z.enum(['payment', 'refund']).default('payment'),
  occurredOn: isoDate,
  description: z.string().trim().min(1, 'Required').max(500),
  amount: nonZero,
  currency: currencyCode.default('USD'),
  fxRate: optRate,
  categoryId: optUuid,
  subcategoryId: optUuid,
  departmentId: optUuid,
  vendorId: optUuid,
  /** Creates (or reuses) a vendor by name when vendorId is not given. */
  vendorName: optionalText(200),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
  status: z.enum(EXPENSE_STATUSES).default('paid'),
  responsiblePerson: optionalText(200),
  employeeId: optUuid,
  campaignId: optUuid,
  contentProjectId: optUuid,
  productId: optUuid,
  receiptAttachmentId: optUuid,
  accountId: optUuid,
  notes: optionalText(),
});
export type ExpenseInput = z.input<typeof expenseInputSchema>;

export const accountInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(ACCOUNT_TYPES),
  currency: currencyCode.default('USD'),
  openingBalance: decimalString.default('0'),
  openingBalanceDate: isoDate.optional().nullable(),
  network: optionalText(60),
  walletAddress: optionalText(200),
  institution: optionalText(120),
  isActive: z.boolean().default(true),
  notes: optionalText(),
});
export type AccountInput = z.input<typeof accountInputSchema>;

export const transferInputSchema = z
  .object({
    occurredOn: isoDate,
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    amountSent: nonZero,
    /** Defaults to amountSent (same-currency transfer). */
    amountReceived: nonZero.optional().nullable(),
    notes: optionalText(),
  })
  .refine((t) => t.fromAccountId !== t.toAccountId, { message: 'Choose two different accounts', path: ['toAccountId'] });
export type TransferInput = z.input<typeof transferInputSchema>;

export const cryptoInputSchema = z.object({
  transactionAt: z.string().datetime({ offset: true }).or(isoDate),
  assetCode: currencyCode,
  network: optionalText(60),
  amountCrypto: nonZero,
  /** USD per 1 unit of the asset at transaction time. */
  exchangeRate: nonZero,
  networkFeeCrypto: positiveDecimalString.default('0'),
  providerFeeUsd: positiveDecimalString.default('0'),
  provider: optionalText(80),
  walletAddress: optionalText(200),
  txHash: optionalText(200),
  customerId: optUuid,
  productId: optUuid,
  accountId: optUuid,
  paymentStatus: z.enum(CRYPTO_PAYMENT_STATUSES).default('confirmed'),
  settlementStatus: z.enum(SETTLEMENT_STATUSES).default('unsettled'),
  notes: optionalText(),
  /** When true and the payment is confirmed, also record it as income (linked payment). */
  recordAsIncome: z.boolean().default(true),
});
export type CryptoInput = z.input<typeof cryptoInputSchema>;

export const exchangeRateInputSchema = z.object({
  baseCode: currencyCode,
  rateDate: isoDate,
  rate: nonZero,
});

export const categoryInputSchema = z.object({
  kind: z.enum(CATEGORY_KINDS),
  name: z.string().trim().min(1).max(80),
  parentId: optUuid,
  color: optionalText(20),
  isArchived: z.boolean().default(false),
});

export const namedInputSchema = z.object({ name: z.string().trim().min(1).max(120), isArchived: z.boolean().default(false) });

export const vendorInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: optionalText(300),
  notes: optionalText(),
});

export const assetInputSchema = z.object({
  code: currencyCode,
  name: z.string().trim().min(1).max(80),
  kind: z.enum(ASSET_KINDS),
  decimals: z.coerce.number().int().min(0).max(18).default(2),
  isActive: z.boolean().default(true),
});

/** Minimal customer creation from transaction forms; full CRM arrives in Phase 4. */
export const listQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().trim().max(200).optional(),
  status: z.string().max(40).optional(),
  categoryId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  source: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const IMPORT_ENTITIES = ['income', 'expenses'] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];

export const importRequestSchema = z.object({
  entityType: z.enum(IMPORT_ENTITIES),
  fileName: z.string().max(200).optional(),
  csv: z.string().min(1).max(5_000_000),
  /** target field -> CSV column header */
  mapping: z.record(z.string(), z.string()),
});
export type ImportRequest = z.infer<typeof importRequestSchema>;

/** Importable fields per entity, with the headers we auto-detect. */
export const IMPORT_FIELDS: Record<ImportEntity, Array<{ field: string; label: string; required?: boolean; aliases: string[] }>> = {
  income: [
    { field: 'externalId', label: 'External ID / Reference', aliases: ['id', 'external id', 'transaction id', 'reference', 'ref'] },
    { field: 'occurredOn', label: 'Date', required: true, aliases: ['date', 'payment date', 'occurred on'] },
    { field: 'amount', label: 'Amount', required: true, aliases: ['amount', 'total', 'sum'] },
    { field: 'currency', label: 'Currency', aliases: ['currency', 'ccy'] },
    { field: 'fxRate', label: 'Exchange rate to USD', aliases: ['fx rate', 'exchange rate', 'rate'] },
    { field: 'feeUsd', label: 'Fee (USD)', aliases: ['fee', 'fees', 'fee usd'] },
    { field: 'customer', label: 'Customer (email or name)', aliases: ['customer', 'customer email', 'email', 'client'] },
    { field: 'product', label: 'Product', aliases: ['product', 'plan'] },
    { field: 'category', label: 'Revenue category', aliases: ['category', 'revenue category'] },
    { field: 'description', label: 'Description', aliases: ['description', 'memo', 'details'] },
    { field: 'paymentMethod', label: 'Payment method', aliases: ['payment method', 'method'] },
    { field: 'status', label: 'Status', aliases: ['status', 'payment status'] },
    { field: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comment'] },
  ],
  expenses: [
    { field: 'externalId', label: 'External ID / Reference', aliases: ['id', 'external id', 'transaction id', 'reference', 'ref'] },
    { field: 'occurredOn', label: 'Date', required: true, aliases: ['date', 'payment date', 'occurred on'] },
    { field: 'description', label: 'Description', required: true, aliases: ['description', 'memo', 'details', 'name'] },
    { field: 'amount', label: 'Amount', required: true, aliases: ['amount', 'total', 'sum', 'cost'] },
    { field: 'currency', label: 'Currency', aliases: ['currency', 'ccy'] },
    { field: 'fxRate', label: 'Exchange rate to USD', aliases: ['fx rate', 'exchange rate', 'rate'] },
    { field: 'category', label: 'Category', aliases: ['category'] },
    { field: 'subcategory', label: 'Subcategory', aliases: ['subcategory', 'sub category'] },
    { field: 'department', label: 'Department', aliases: ['department', 'dept'] },
    { field: 'vendor', label: 'Vendor', aliases: ['vendor', 'supplier', 'payee'] },
    { field: 'paymentMethod', label: 'Payment method', aliases: ['payment method', 'method'] },
    { field: 'responsiblePerson', label: 'Responsible person', aliases: ['responsible', 'responsible person', 'owner'] },
    { field: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comment'] },
  ],
};
