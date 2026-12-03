import {
  boolean, check, date, index, integer, pgTable, text, uniqueIndex, uuid, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amountCol, pk, rateCol, softDelete, timestamps } from './_helpers';
import { accountType, assetKind, categoryKind, recordSource } from './enums';
import { users } from './core';

import { orgRef } from './_org';

/** Currencies and crypto assets usable in records (USD, EUR, USDT, BTC, …). Configurable per org. */
export const assets = pgTable(
  'assets',
  {
    id: pk(),
    organizationId: orgRef(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: assetKind('kind').notNull(),
    decimals: integer('decimals').notNull().default(2),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [uniqueIndex('assets_org_code_uq').on(t.organizationId, t.code)],
);

/** Historical rates: 1 `base_code` = `rate` × `quote_code` on `rate_date`. */
export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: pk(),
    organizationId: orgRef(),
    baseCode: text('base_code').notNull(),
    quoteCode: text('quote_code').notNull().default('USD'),
    rate: rateCol('rate').notNull(),
    rateDate: date('rate_date').notNull(),
    source: recordSource('source').notNull().default('manual'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('exchange_rates_uq').on(t.organizationId, t.baseCode, t.quoteCode, t.rateDate),
    check('exchange_rates_rate_positive', sql`${t.rate} > 0`),
  ],
);

/** Editable two-level category tree for income and expenses (unlimited custom categories). */
export const categories = pgTable(
  'categories',
  {
    id: pk(),
    organizationId: orgRef(),
    kind: categoryKind('kind').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    color: text('color'),
    sortOrder: integer('sort_order').notNull().default(0),
    isArchived: boolean('is_archived').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    index('categories_org_kind_idx').on(t.organizationId, t.kind),
    uniqueIndex('categories_name_uq').on(t.organizationId, t.kind, sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`, sql`lower(${t.name})`),
  ],
);

export const departments = pgTable(
  'departments',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    isArchived: boolean('is_archived').notNull().default(false),
    ...timestamps(),
  },
  (t) => [uniqueIndex('departments_name_uq').on(t.organizationId, sql`lower(${t.name})`)],
);

export const vendors = pgTable(
  'vendors',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    website: text('website'),
    notes: text('notes'),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [uniqueIndex('vendors_name_uq').on(t.organizationId, sql`lower(${t.name})`)],
);

/** Where money sits: bank accounts, cash, crypto wallets, provider balances. Used for cash balance. */
export const financialAccounts = pgTable('financial_accounts', {
  id: pk(),
  organizationId: orgRef(),
  name: text('name').notNull(),
  type: accountType('type').notNull(),
  currency: text('currency').notNull().default('USD'),
  openingBalance: amountCol('opening_balance').notNull().default('0'),
  openingBalanceDate: date('opening_balance_date'),
  /** Opening balance valued in the reporting currency at opening date. */
  openingFxRate: rateCol('opening_fx_rate').notNull().default('1'),
  network: text('network'),
  walletAddress: text('wallet_address'),
  institution: text('institution'),
  isActive: boolean('is_active').notNull().default(true),
  notes: text('notes'),
  ...timestamps(),
  ...softDelete(),
});

/** Uploaded files (receipts, invoices). Stored on local disk under storage/ for now. */
export const attachments = pgTable('attachments', {
  id: pk(),
  organizationId: orgRef(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  sha256: text('sha256').notNull(),
  uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps(),
});
