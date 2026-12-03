import { z } from 'zod';
import { BILLING_INTERVALS, CUSTOMER_STATUSES, PRICING_MODELS, PRODUCT_STATUSES, SUBSCRIPTION_STATUSES } from '../enums';
import { currencyCode, isoDate, optionalText, positiveDecimalString } from './common';

const optUuid = z.string().uuid().optional().nullable();

export const customerInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(200),
  email: z.string().trim().email('Not a valid email').max(320).optional().nullable().or(z.literal('').transform(() => null)),
  company: optionalText(200),
  registeredOn: isoDate.optional().nullable(),
  /** Used only while the customer has no subscriptions; otherwise derived from them. */
  status: z.enum(CUSTOMER_STATUSES).default('lead'),
  acquisitionSource: optionalText(200),
  campaignId: optUuid,
  notes: optionalText(),
});
export type CustomerInput = z.input<typeof customerInputSchema>;

export const subscriptionInputSchema = z
  .object({
    customerId: z.string().uuid(),
    productId: z.string().uuid(),
    amount: positiveDecimalString,
    currency: currencyCode.default('USD'),
    billingInterval: z.enum(BILLING_INTERVALS).default('monthly'),
    customIntervalDays: z.coerce.number().int().min(1).max(3650).optional().nullable(),
    status: z.enum(SUBSCRIPTION_STATUSES).default('active'),
    startedOn: isoDate,
    trialEndsOn: isoDate.optional().nullable(),
    currentPeriodEnd: isoDate.optional().nullable(),
    cancelledOn: isoDate.optional().nullable(),
    /** Last day of service: from this date it no longer counts toward MRR. Defaults to today when cancelled/expired. */
    endedOn: isoDate.optional().nullable(),
    notes: optionalText(),
  })
  .refine((v) => v.billingInterval !== 'custom' || !!v.customIntervalDays, { message: 'Enter the number of days', path: ['customIntervalDays'] })
  .refine((v) => !v.endedOn || v.endedOn >= v.startedOn, { message: 'Ends before it starts', path: ['endedOn'] })
  .refine((v) => !v.trialEndsOn || v.trialEndsOn >= v.startedOn, { message: 'Trial ends before it starts', path: ['trialEndsOn'] });
export type SubscriptionInput = z.input<typeof subscriptionInputSchema>;

export const subscriptionEndSchema = z.object({
  status: z.enum(['cancelled', 'expired', 'paused']).default('cancelled'),
  endedOn: isoDate.optional(),
});

export const productInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(200),
  description: optionalText(),
  pricingModel: z.enum(PRICING_MODELS).default('subscription'),
  defaultPrice: positiveDecimalString.optional().nullable().or(z.literal('').transform(() => null)),
  currency: currencyCode.default('USD'),
  billingInterval: z.enum(BILLING_INTERVALS).optional().nullable(),
  status: z.enum(PRODUCT_STATUSES).default('active'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable(),
});
export type ProductInput = z.input<typeof productInputSchema>;
