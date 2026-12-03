import { check, date, index, pgTable, text, timestamp, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amountCol, pk, provenance, rateCol, reportingCol, softDelete, timestamps } from './_helpers';
import {
  cryptoPaymentStatus, expenseStatus, paymentKind, paymentMethod, paymentStatus, settlementStatus,
} from './enums';
import { createdByRef, orgRef } from './_org';
import { attachments, categories, departments, financialAccounts, vendors } from './reference';
import { customers, externalUq, products, subscriptions } from './crm';
import { campaigns, contentProjects } from './growth';
import { employees } from './team';

/**
 * Income. Each row keeps the original amount/currency, the rate at transaction time and the
 * USD value. Refunds are separate rows (kind = 'refund') pointing at the original payment,
 * so revenue history is never rewritten. Only status = 'completed' is recognised revenue.
 */
export const payments = pgTable(
  'payments',
  {
    id: pk(),
    organizationId: orgRef(),
    kind: paymentKind('kind').notNull().default('payment'),
    refundOfPaymentId: uuid('refund_of_payment_id').references((): AnyPgColumn => payments.id, { onDelete: 'restrict' }),
    occurredOn: date('occurred_on').notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id, { onDelete: 'set null' }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    description: text('description'),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull().default('USD'),
    fxRate: rateCol('fx_rate').notNull().default('1'),
    amountUsd: reportingCol('amount_usd').notNull(),
    /** Processing/provider fees in USD (card processor, crypto provider…). Net = amount_usd - fee_usd. */
    feeUsd: reportingCol('fee_usd').notNull().default('0'),
    paymentMethod: paymentMethod('payment_method'),
    status: paymentStatus('status').notNull().default('completed'),
    accountId: uuid('account_id').references(() => financialAccounts.id, { onDelete: 'set null' }),
    transactionReference: text('transaction_reference'),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('payments_org_date_idx').on(t.organizationId, t.occurredOn),
    index('payments_org_customer_idx').on(t.organizationId, t.customerId),
    index('payments_org_product_idx').on(t.organizationId, t.productId),
    externalUq('payments_external_uq', t),
    check('payments_amount_pos', sql`${t.amount} > 0`),
    check('payments_fx_pos', sql`${t.fxRate} > 0`),
    check('payments_fee_nonneg', sql`${t.feeUsd} >= 0`),
    check('payments_refund_link', sql`(${t.kind} = 'refund') = (${t.refundOfPaymentId} is not null)`),
  ],
);

/** Actual operating expenses. Planned / recurring expectations live elsewhere until paid. */
export const expenses = pgTable(
  'expenses',
  {
    id: pk(),
    organizationId: orgRef(),
    kind: paymentKind('kind').notNull().default('payment'),
    occurredOn: date('occurred_on').notNull(),
    description: text('description').notNull(),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull().default('USD'),
    fxRate: rateCol('fx_rate').notNull().default('1'),
    amountUsd: reportingCol('amount_usd').notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: uuid('subcategory_id').references(() => categories.id, { onDelete: 'set null' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    paymentMethod: paymentMethod('payment_method'),
    status: expenseStatus('status').notNull().default('paid'),
    responsiblePerson: text('responsible_person'),
    employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    contentProjectId: uuid('content_project_id').references(() => contentProjects.id, { onDelete: 'set null' }),
    /** Direct cost of a product (for product profitability). */
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    receiptAttachmentId: uuid('receipt_attachment_id').references(() => attachments.id, { onDelete: 'set null' }),
    accountId: uuid('account_id').references(() => financialAccounts.id, { onDelete: 'set null' }),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('expenses_org_date_idx').on(t.organizationId, t.occurredOn),
    index('expenses_org_category_idx').on(t.organizationId, t.categoryId),
    index('expenses_org_department_idx').on(t.organizationId, t.departmentId),
    index('expenses_org_campaign_idx').on(t.organizationId, t.campaignId),
    index('expenses_org_product_idx').on(t.organizationId, t.productId),
    externalUq('expenses_external_uq', t),
    check('expenses_amount_pos', sql`${t.amount} > 0`),
    check('expenses_fx_pos', sql`${t.fxRate} > 0`),
  ],
);

/** Internal transfers between own accounts. Never income or expense. */
export const transfers = pgTable(
  'transfers',
  {
    id: pk(),
    organizationId: orgRef(),
    occurredOn: date('occurred_on').notNull(),
    fromAccountId: uuid('from_account_id').notNull().references(() => financialAccounts.id, { onDelete: 'restrict' }),
    toAccountId: uuid('to_account_id').notNull().references(() => financialAccounts.id, { onDelete: 'restrict' }),
    amountSent: amountCol('amount_sent').notNull(),
    currencySent: text('currency_sent').notNull(),
    amountReceived: amountCol('amount_received').notNull(),
    currencyReceived: text('currency_received').notNull(),
    fxRate: rateCol('fx_rate').notNull().default('1'),
    amountUsd: reportingCol('amount_usd').notNull(),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    externalUq('transfers_external_uq', t),
    check('transfers_distinct_accounts', sql`${t.fromAccountId} <> ${t.toAccountId}`),
    check('transfers_amounts_pos', sql`${t.amountSent} > 0 and ${t.amountReceived} > 0`),
  ],
);

/**
 * Crypto payment ledger (TriBit or manual). Keeps the original asset amount and valuation:
 * gross_value_usd  = amount_crypto × exchange_rate (value received at transaction time)
 * net_amount_usd   = gross_value_usd − provider_fee_usd − network_fee_usd (actually available)
 * When the payment is recognised as income it links to a `payments` row via payment_id.
 */
export const cryptoTransactions = pgTable(
  'crypto_transactions',
  {
    id: pk(),
    organizationId: orgRef(),
    transactionAt: timestamp('transaction_at', { withTimezone: true }).notNull(),
    assetCode: text('asset_code').notNull(),
    network: text('network'),
    amountCrypto: amountCol('amount_crypto').notNull(),
    exchangeRate: rateCol('exchange_rate').notNull(),
    grossValueUsd: reportingCol('gross_value_usd').notNull(),
    networkFeeCrypto: amountCol('network_fee_crypto').notNull().default('0'),
    networkFeeUsd: reportingCol('network_fee_usd').notNull().default('0'),
    provider: text('provider'),
    providerFeeUsd: reportingCol('provider_fee_usd').notNull().default('0'),
    netAmountUsd: reportingCol('net_amount_usd').notNull(),
    walletAddress: text('wallet_address'),
    txHash: text('tx_hash'),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    accountId: uuid('account_id').references(() => financialAccounts.id, { onDelete: 'set null' }),
    paymentStatus: cryptoPaymentStatus('payment_status').notNull().default('pending'),
    settlementStatus: settlementStatus('settlement_status').notNull().default('unsettled'),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('crypto_tx_org_date_idx').on(t.organizationId, t.transactionAt),
    index('crypto_tx_hash_idx').on(t.organizationId, t.txHash),
    externalUq('crypto_tx_external_uq', t),
    check('crypto_tx_amount_pos', sql`${t.amountCrypto} > 0`),
    check('crypto_tx_rate_pos', sql`${t.exchangeRate} > 0`),
    check('crypto_tx_fees_nonneg', sql`${t.networkFeeUsd} >= 0 and ${t.providerFeeUsd} >= 0 and ${t.networkFeeCrypto} >= 0`),
  ],
);
