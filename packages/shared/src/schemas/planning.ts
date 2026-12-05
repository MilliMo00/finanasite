import { z } from 'zod';
import { BILLING_INTERVALS, PAYMENT_METHODS, PLANNED_EXPENSE_STATUSES, RECURRING_STATUSES } from '../enums';
import { currencyCode, isoDate, optionalText, positiveDecimalString } from './common';

const optUuid = z.string().uuid().optional().nullable();
const amount = positiveDecimalString.refine((v) => Number(v) > 0, 'Must be greater than 0');

export const recurringInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(200),
    amount,
    currency: currencyCode.default('USD'),
    categoryId: optUuid,
    subcategoryId: optUuid,
    departmentId: optUuid,
    vendorId: optUuid,
    vendorName: optionalText(200),
    billingInterval: z.enum(BILLING_INTERVALS).default('monthly'),
    customIntervalDays: z.coerce.number().int().min(1).max(3650).optional().nullable(),
    startOn: isoDate,
    /** Next expected payment. Defaults to the first schedule date on or after today. */
    nextPaymentOn: isoDate.optional().nullable(),
    endOn: isoDate.optional().nullable(),
    paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
    status: z.enum(RECURRING_STATUSES).default('active'),
    notes: optionalText(),
  })
  .refine((v) => v.billingInterval !== 'custom' || !!v.customIntervalDays, { message: 'Enter the number of days', path: ['customIntervalDays'] })
  .refine((v) => !v.endOn || v.endOn >= v.startOn, { message: 'End date is before start date', path: ['endOn'] });
export type RecurringInput = z.input<typeof recurringInputSchema>;

/** Confirm an expected payment: creates the actual expense. Defaults come from the template. */
export const confirmPaymentSchema = z.object({
  occurredOn: isoDate.optional(),
  amount: amount.optional(),
  /** Paid in another currency than planned (e.g. from a USDT wallet): then the amount is required, in that currency. */
  currency: currencyCode.optional(),
  fxRate: positiveDecimalString.optional().nullable(),
  accountId: optUuid,
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
  receiptAttachmentId: optUuid,
  notes: optionalText(),
});
export type ConfirmPaymentInput = z.input<typeof confirmPaymentSchema>;

export const plannedInputSchema = z.object({
  description: z.string().trim().min(1, 'Required').max(500),
  amount,
  currency: currencyCode.default('USD'),
  categoryId: optUuid,
  subcategoryId: optUuid,
  departmentId: optUuid,
  vendorId: optUuid,
  vendorName: optionalText(200),
  campaignId: optUuid,
  contentProjectId: optUuid,
  dueOn: isoDate,
  /** `paid` is set only by confirming payment. */
  status: z.enum(PLANNED_EXPENSE_STATUSES).exclude(['paid']).default('planned'),
  notes: optionalText(),
});
export type PlannedInput = z.input<typeof plannedInputSchema>;

export const monthKey = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM');

export const budgetUpsertSchema = z.object({
  month: monthKey,
  departmentId: z.string().uuid(),
  /** Empty / null removes the budget. */
  amountUsd: positiveDecimalString.optional().nullable().or(z.literal('').transform(() => null)),
  notes: optionalText(),
});

export const budgetCopySchema = z.object({ fromMonth: monthKey, toMonth: monthKey, overwrite: z.boolean().default(false) });

export const FORECAST_HORIZONS = [3, 6, 12, 24, 36] as const;

export const forecastOverridesSchema = z
  .object({
    revenueModel: z.enum(['customers', 'growth']),
    startingCustomers: z.number().min(0).max(1e7),
    newCustomersPerMonth: z.number().min(0).max(1e6),
    churnRatePct: z.number().min(0).max(100),
    arpu: z.number().min(0).max(1e7),
    baseMonthlyRevenue: z.number().min(0).max(1e10),
    revenueGrowthPct: z.number().min(-100).max(1000),
    feeRatePct: z.number().min(0).max(100),
    aiCostPct: z.number().min(0).max(100),
    marketingMonthly: z.number().min(0).max(1e9),
    salariesMonthly: z.number().min(0).max(1e9),
    otherCostsMonthly: z.number().min(0).max(1e9),
    costGrowthPct: z.number().min(-100).max(1000),
    includeRecurring: z.boolean(),
    includePlanned: z.boolean(),
  })
  .partial()
  .strict();
export type ForecastOverrides = z.infer<typeof forecastOverridesSchema>;
