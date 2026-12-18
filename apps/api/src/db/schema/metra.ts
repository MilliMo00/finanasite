import { bigint, date, index, integer, numeric, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { pk, reportingCol, timestamps } from './_helpers';
import { orgRef } from './_org';

/**
 * METRA AI platform data, mirrored from METRA's read-only export (integrations/metra-ai).
 * Not financial records: the money itself comes from TriBit. A re-sync of a day replaces that day.
 */

/** Each METRA balance top-up: who paid which TriBit invoice. Context only — never income (TriBit already imports it). */
export const metraTopups = pgTable(
  'metra_topups',
  {
    id: pk(),
    organizationId: orgRef(),
    /** METRA ledger transaction id. */
    externalId: text('external_id').notNull(),
    metraUserId: text('metra_user_id').notNull(),
    email: text('email'),
    amountUsd: reportingCol('amount_usd').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    /** TriBit (Crypto Cloud) invoice / order id of the payment. */
    invoiceId: text('invoice_id'),
    orderId: text('order_id'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('metra_topups_org_ext_uq').on(t.organizationId, t.externalId),
    index('metra_topups_org_at_idx').on(t.organizationId, t.occurredAt),
    index('metra_topups_org_invoice_idx').on(t.organizationId, t.invoiceId),
  ],
);

/** What METRA customers spend their balance on, per day and kind (1 coin = 1 USD). */
export const metraSpendDaily = pgTable(
  'metra_spend_daily',
  {
    id: pk(),
    organizationId: orgRef(),
    day: date('day').notNull(),
    /** METRA ledger kind: channel_daily, crm_monthly, bot_monthly, crm_ai, … */
    kind: text('kind').notNull(),
    amountUsd: reportingCol('amount_usd').notNull(),
    transactions: integer('transactions').notNull(),
    users: integer('users').notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('metra_spend_org_day_kind_uq').on(t.organizationId, t.day, t.kind)],
);

/** AI calls per day and model: post generation ('posts') and CRM funnels ('crm'), with the provider cost. */
export const metraAiUsageDaily = pgTable(
  'metra_ai_usage_daily',
  {
    id: pk(),
    organizationId: orgRef(),
    day: date('day').notNull(),
    surface: text('surface').notNull(),
    provider: text('provider').notNull().default(''),
    model: text('model').notNull(),
    requestType: text('request_type').notNull().default(''),
    /** null when METRA didn't report a count. */
    calls: integer('calls'),
    tokens: bigint('tokens', { mode: 'number' }),
    costUsd: numeric('cost_usd', { precision: 20, scale: 6 }).notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('metra_ai_org_day_uq').on(t.organizationId, t.day, t.surface, t.provider, t.model, t.requestType)],
);

/**
 * METRA sign-ups per registration day (admins / support excluded): how many registered, how many of
 * them ever topped up, how many are still active now (a real debit in the last 30 days) with / without
 * a top-up. The last three are "as of the last sync", so the whole history is re-read once a day.
 */
export const metraSignupsDaily = pgTable(
  'metra_signups_daily',
  {
    id: pk(),
    organizationId: orgRef(),
    day: date('day').notNull(),
    signups: integer('signups').notNull(),
    deposited: integer('deposited').notNull(),
    activeDeposited: integer('active_deposited').notNull(),
    activeWithoutDeposit: integer('active_without_deposit').notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('metra_signups_org_day_uq').on(t.organizationId, t.day)],
);

/**
 * METRA's Traffic section per day, all teams: the customers' own ad traffic (clicks on their landings,
 * joins of their channels, bot starts) and the conversions they report (registrations, first deposits,
 * redeposits with the revenue in USD). That revenue is the teams' money, not METRA's.
 */
export const metraTrafficDaily = pgTable(
  'metra_traffic_daily',
  {
    id: pk(),
    organizationId: orgRef(),
    day: date('day').notNull(),
    clicks: integer('clicks').notNull(),
    subscriptions: integer('subscriptions').notNull(),
    unsubscribes: integer('unsubscribes').notNull(),
    botStarts: integer('bot_starts').notNull(),
    registrations: integer('registrations').notNull(),
    firstDeposits: integer('first_deposits').notNull(),
    redeposits: integer('redeposits').notNull(),
    fdRevenueUsd: reportingCol('fd_revenue_usd').notNull(),
    rdRevenueUsd: reportingCol('rd_revenue_usd').notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('metra_traffic_org_day_uq').on(t.organizationId, t.day)],
);
