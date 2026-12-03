import { check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amountCol, pk, reportingCol, softDelete, timestamps } from './_helpers';
import {
  billingInterval, forecastScenario, occurrenceStatus, paymentMethod, plannedExpenseStatus, recurringStatus,
} from './enums';
import { createdByRef, orgRef } from './_org';
import { categories, departments, vendors } from './reference';
import { expenses } from './finance';
import { campaigns, contentProjects } from './growth';

export const recurringExpenses = pgTable(
  'recurring_expenses',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull().default('USD'),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: uuid('subcategory_id').references(() => categories.id, { onDelete: 'set null' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    billingInterval: billingInterval('billing_interval').notNull().default('monthly'),
    customIntervalDays: integer('custom_interval_days'),
    startOn: date('start_on').notNull(),
    nextPaymentOn: date('next_payment_on'),
    endOn: date('end_on'),
    paymentMethod: paymentMethod('payment_method'),
    status: recurringStatus('status').notNull().default('active'),
    notes: text('notes'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('recurring_org_status_idx').on(t.organizationId, t.status),
    check('recurring_amount_pos', sql`${t.amount} > 0`),
    check(
      'recurring_custom_days',
      sql`(${t.billingInterval} <> 'custom') or (${t.customIntervalDays} is not null and ${t.customIntervalDays} >= 1)`,
    ),
  ],
);

/** Expected payments generated from a recurring expense. Become actual only when linked to an expense. */
export const recurringExpenseOccurrences = pgTable(
  'recurring_expense_occurrences',
  {
    id: pk(),
    organizationId: orgRef(),
    recurringExpenseId: uuid('recurring_expense_id').notNull().references(() => recurringExpenses.id, { onDelete: 'cascade' }),
    dueOn: date('due_on').notNull(),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull(),
    status: occurrenceStatus('status').notNull().default('expected'),
    expenseId: uuid('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('recurring_occurrence_uq').on(t.recurringExpenseId, t.dueOn),
    index('recurring_occurrence_org_due_idx').on(t.organizationId, t.dueOn),
  ],
);

/** Future expenses. Never affect actual profit; when paid they link to a real expense row. */
export const plannedExpenses = pgTable(
  'planned_expenses',
  {
    id: pk(),
    organizationId: orgRef(),
    description: text('description').notNull(),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull().default('USD'),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: uuid('subcategory_id').references(() => categories.id, { onDelete: 'set null' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'set null' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    contentProjectId: uuid('content_project_id').references(() => contentProjects.id, { onDelete: 'set null' }),
    dueOn: date('due_on').notNull(),
    status: plannedExpenseStatus('status').notNull().default('planned'),
    expenseId: uuid('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
    notes: text('notes'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('planned_org_due_idx').on(t.organizationId, t.dueOn),
    check('planned_amount_pos', sql`${t.amount} > 0`),
  ],
);

/** Monthly budget per department, in reporting currency. `month` is always the 1st of the month. */
export const budgets = pgTable(
  'budgets',
  {
    id: pk(),
    organizationId: orgRef(),
    departmentId: uuid('department_id').notNull().references(() => departments.id, { onDelete: 'cascade' }),
    month: date('month').notNull(),
    amountUsd: reportingCol('amount_usd').notNull(),
    notes: text('notes'),
    createdBy: createdByRef(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('budgets_uq').on(t.organizationId, t.departmentId, t.month),
    check('budgets_month_first', sql`extract(day from ${t.month}) = 1`),
    check('budgets_amount_nonneg', sql`${t.amountUsd} >= 0`),
  ],
);

/** Editable forecast assumptions per scenario (growth, churn, budgets…). */
export const forecastAssumptions = pgTable(
  'forecast_assumptions',
  {
    id: pk(),
    organizationId: orgRef(),
    scenario: forecastScenario('scenario').notNull(),
    assumptions: jsonb('assumptions').$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps(),
  },
  (t) => [uniqueIndex('forecast_assumptions_uq').on(t.organizationId, t.scenario)],
);
