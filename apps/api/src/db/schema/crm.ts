import { check, date, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amountCol, pk, provenance, softDelete, timestamps } from './_helpers';
import { billingInterval, customerStatus, pricingModel, productStatus, subscriptionStatus } from './enums';
import { createdByRef, orgRef } from './_org';
import { campaigns } from './growth';

const externalUq = (name: string, t: { organizationId: any; source: any; externalId: any }) =>
  uniqueIndex(name).on(t.organizationId, t.source, t.externalId).where(sql`${t.externalId} is not null`);

export const products = pgTable(
  'products',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    description: text('description'),
    pricingModel: pricingModel('pricing_model').notNull().default('subscription'),
    defaultPrice: amountCol('default_price'),
    currency: text('currency').notNull().default('USD'),
    billingInterval: billingInterval('billing_interval'),
    status: productStatus('status').notNull().default('active'),
    color: text('color'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex('products_name_uq').on(t.organizationId, sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`),
    externalUq('products_external_uq', t),
  ],
);

export const customers = pgTable(
  'customers',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    email: text('email'),
    company: text('company'),
    registeredOn: date('registered_on'),
    status: customerStatus('status').notNull().default('lead'),
    acquisitionSource: text('acquisition_source'),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    /** Status-change dates used by churn / retention analytics. */
    convertedOn: date('converted_on'),
    churnedOn: date('churned_on'),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('customers_org_status_idx').on(t.organizationId, t.status),
    index('customers_org_email_idx').on(t.organizationId, sql`lower(${t.email})`),
    externalUq('customers_external_uq', t),
  ],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: pk(),
    organizationId: orgRef(),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    status: subscriptionStatus('status').notNull().default('active'),
    amount: amountCol('amount').notNull(),
    currency: text('currency').notNull().default('USD'),
    billingInterval: billingInterval('billing_interval').notNull().default('monthly'),
    customIntervalDays: integer('custom_interval_days'),
    startedOn: date('started_on').notNull(),
    trialEndsOn: date('trial_ends_on'),
    currentPeriodEnd: date('current_period_end'),
    cancelledOn: date('cancelled_on'),
    endedOn: date('ended_on'),
    notes: text('notes'),
    ...provenance(),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('subscriptions_org_customer_idx').on(t.organizationId, t.customerId),
    index('subscriptions_org_product_idx').on(t.organizationId, t.productId),
    externalUq('subscriptions_external_uq', t),
    check('subscriptions_amount_nonneg', sql`${t.amount} >= 0`),
  ],
);

export { externalUq };
