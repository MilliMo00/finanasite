import { boolean, check, date, index, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amountCol, percentCol, pk, provenance, rateCol, reportingCol, softDelete, timestamps } from './_helpers';
import { billingInterval, distributionStatus, employeeStatus, employmentType } from './enums';
import { createdByRef, orgRef } from './_org';
import { departments, financialAccounts } from './reference';

/** Team members, contractors, freelancers. Actual pay is recorded as expenses linked by employee_id. */
export const employees = pgTable(
  'employees',
  {
    id: pk(),
    organizationId: orgRef(),
    fullName: text('full_name').notNull(),
    email: text('email'),
    roleTitle: text('role_title'),
    employmentType: employmentType('employment_type').notNull().default('employee'),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    compensationAmount: amountCol('compensation_amount'),
    compensationCurrency: text('compensation_currency').notNull().default('USD'),
    payInterval: billingInterval('pay_interval'),
    /** Bonus: this percent of the month's net profit (before bonuses)… */
    profitSharePercent: percentCol('profit_share_percent'),
    /** …once monthly revenue (MRR) reaches this amount in USD. Null = from the first dollar. */
    profitShareMinMrr: numeric('profit_share_min_mrr', { precision: 20, scale: 4 }),
    startOn: date('start_on'),
    endOn: date('end_on'),
    status: employeeStatus('status').notNull().default('active'),
    notes: text('notes'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [index('employees_org_idx').on(t.organizationId)],
);

/** Business partners and their configurable profit share. */
export const partners = pgTable(
  'partners',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    email: text('email'),
    sharePercent: percentCol('share_percent').notNull().default('0'),
    isActive: boolean('is_active').notNull().default(true),
    joinedOn: date('joined_on'),
    notes: text('notes'),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [check('partners_share_range', sql`${t.sharePercent} >= 0 and ${t.sharePercent} <= 100`)],
);

/** Capital put into the company by partners. Not revenue. */
export const partnerContributions = pgTable(
  'partner_contributions',
  {
    id: pk(),
    organizationId: orgRef(),
    partnerId: uuid('partner_id').notNull().references(() => partners.id, { onDelete: 'restrict' }),
    occurredOn: date('occurred_on').notNull(),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull().default('USD'),
    fxRate: rateCol('fx_rate').notNull().default('1'),
    amountUsd: reportingCol('amount_usd').notNull(),
    accountId: uuid('account_id').references(() => financialAccounts.id, { onDelete: 'set null' }),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [check('partner_contributions_amount_pos', sql`${t.amount} > 0`)],
);

/**
 * Profit distribution events. Never executed automatically; the calculation snapshot is stored
 * so every distribution stays transparent and reproducible. Not an operating expense.
 */
export const distributions = pgTable('distributions', {
  id: pk(),
  organizationId: orgRef(),
  periodStart: date('period_start').notNull(),
  periodEnd: date('period_end').notNull(),
  netProfitUsd: reportingCol('net_profit_usd').notNull(),
  retainedPercent: percentCol('retained_percent').notNull().default('0'),
  retainedUsd: reportingCol('retained_usd').notNull(),
  distributableUsd: reportingCol('distributable_usd').notNull(),
  calculation: jsonb('calculation').$type<Record<string, unknown>>().notNull().default({}),
  status: distributionStatus('status').notNull().default('draft'),
  paidOn: date('paid_on'),
  notes: text('notes'),
  createdBy: createdByRef(),
  ...timestamps(),
  ...softDelete(),
});

export const distributionAllocations = pgTable(
  'distribution_allocations',
  {
    id: pk(),
    organizationId: orgRef(),
    distributionId: uuid('distribution_id').notNull().references(() => distributions.id, { onDelete: 'cascade' }),
    partnerId: uuid('partner_id').notNull().references(() => partners.id, { onDelete: 'restrict' }),
    sharePercent: percentCol('share_percent').notNull(),
    amountUsd: reportingCol('amount_usd').notNull(),
    paidOn: date('paid_on'),
    accountId: uuid('account_id').references(() => financialAccounts.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [uniqueIndex('distribution_allocations_uq').on(t.distributionId, t.partnerId)],
);
