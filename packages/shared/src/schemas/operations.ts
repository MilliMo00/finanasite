import { z } from 'zod';
import { BILLING_INTERVALS, CAMPAIGN_OUTCOMES, CAMPAIGN_STATUSES, EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, PAYMENT_METHODS, PROJECT_STATUSES } from '../enums';
import { currencyCode, isoDate, optionalText, positiveDecimalString } from './common';

const optUuid = z.string().uuid().optional().nullable();
const optDate = isoDate.optional().nullable();
const optAmount = positiveDecimalString.optional().nullable().or(z.literal('').transform(() => null));
const amount = positiveDecimalString.refine((v) => Number(v) > 0, 'Must be greater than 0');
const percent = z.coerce.number().min(0, 'Between 0 and 100').max(100, 'Between 0 and 100');
const email = z.string().trim().toLowerCase().email('Not a valid email').max(320).optional().nullable().or(z.literal('').transform(() => null));
const datesInOrder = <T extends Record<string, unknown>>(from: keyof T, to: keyof T) =>
  (v: T) => !v[from] || !v[to] || String(v[to]) >= String(v[from]);

export const campaignInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(200),
    platform: optionalText(100),
    status: z.enum(CAMPAIGN_STATUSES).default('active'),
    startOn: optDate,
    endOn: optDate,
    budgetUsd: optAmount,
    notes: optionalText(10000),
    links: z.array(z.object({
      label: optionalText(200),
      url: z.string().trim().min(1).max(2000).refine((u) => /^https?:\/\/\S+$/i.test(u), 'Not a valid link (https://…)'),
    })).max(30).default([]),
    outcome: z.enum(CAMPAIGN_OUTCOMES).optional().nullable(),
    conclusion: optionalText(10000),
  })
  .refine(datesInOrder('startOn', 'endOn'), { message: 'Ends before it starts', path: ['endOn'] });

const optCount = z.coerce.number().int('Whole number').min(0, 'Not negative').max(100_000_000).optional().nullable()
  .or(z.literal('').transform(() => null));

/** What a strategy brought, noted when seen. At least one number or a note. */
export const campaignResultInputSchema = z
  .object({
    observedOn: isoDate,
    audience: optCount,
    signups: optCount,
    paying: optCount,
    revenueUsd: optAmount,
    note: optionalText(5000),
  })
  .refine((v) => v.audience != null || v.signups != null || v.paying != null || v.revenueUsd != null || !!v.note, { message: 'Fill in a number or a note', path: ['note'] });

export const contentProjectInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(200),
    contentType: optionalText(100),
    status: z.enum(PROJECT_STATUSES).default('planned'),
    startOn: optDate,
    dueOn: optDate,
    budgetUsd: optAmount,
    notes: optionalText(),
  })
  .refine(datesInOrder('startOn', 'dueOn'), { message: 'Due before it starts', path: ['dueOn'] });

export const employeeInputSchema = z
  .object({
    fullName: z.string().trim().min(1, 'Required').max(200),
    email,
    roleTitle: optionalText(200),
    employmentType: z.enum(EMPLOYMENT_TYPES).default('employee'),
    departmentId: optUuid,
    compensationAmount: optAmount,
    compensationCurrency: currencyCode.default('USD'),
    payInterval: z.enum(BILLING_INTERVALS).exclude(['custom']).optional().nullable(),
    /** Bonus as a percent of the month's net profit (before bonuses). */
    profitSharePercent: optAmount.refine((v) => v === null || v === undefined || Number(v) <= 100, 'At most 100'),
    /** The bonus applies once monthly revenue reaches this (USD). */
    profitShareMinMrr: optAmount,
    startOn: optDate,
    endOn: optDate,
    status: z.enum(EMPLOYEE_STATUSES).default('active'),
    notes: optionalText(),
  })
  .refine(datesInOrder('startOn', 'endOn'), { message: 'Ends before it starts', path: ['endOn'] })
  .refine((v) => !v.compensationAmount || !!v.payInterval, { message: 'How often is this paid?', path: ['payInterval'] });

/** What a team payment is; maps to a subcategory of the "Team" expense category. */
export const PAY_TYPES = ['salary', 'bonus', 'commission', 'contractor'] as const;
export type PayType = (typeof PAY_TYPES)[number];
export const PAY_TYPE_SUBCATEGORY: Record<PayType, string> = {
  salary: 'Salaries', bonus: 'Bonuses', commission: 'Commissions', contractor: 'Contractors',
};

export const teamPaymentSchema = z.object({
  payType: z.enum(PAY_TYPES).default('salary'),
  occurredOn: isoDate,
  amount,
  currency: currencyCode.default('USD'),
  fxRate: positiveDecimalString.optional().nullable(),
  accountId: optUuid,
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
  description: optionalText(500),
  notes: optionalText(),
});

export const partnerInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(200),
  email,
  sharePercent: percent,
  isActive: z.boolean().default(true),
  joinedOn: optDate,
  notes: optionalText(),
});

export const contributionInputSchema = z.object({
  partnerId: z.string().uuid(),
  occurredOn: isoDate,
  amount,
  currency: currencyCode.default('USD'),
  fxRate: positiveDecimalString.optional().nullable(),
  accountId: optUuid,
  notes: optionalText(),
});

export const distributionInputSchema = z
  .object({
    periodStart: isoDate,
    periodEnd: isoDate,
    /** Share of net profit kept in the company (retained earnings). */
    retainedPercent: percent.default(0),
    /** Optional per-partner share overrides for this distribution; defaults to each active partner's share. */
    shares: z.array(z.object({ partnerId: z.string().uuid(), sharePercent: percent })).optional(),
    notes: optionalText(),
  })
  .refine((v) => v.periodEnd >= v.periodStart, { message: 'Ends before it starts', path: ['periodEnd'] })
  .refine((v) => !v.shares || v.shares.reduce((s, x) => s + x.sharePercent, 0) <= 100.0001, { message: 'Shares add up to more than 100%', path: ['shares'] })
  .refine((v) => !v.shares || new Set(v.shares.map((x) => x.partnerId)).size === v.shares.length, { message: 'A partner is listed twice', path: ['shares'] });

export const distributionPaySchema = z.object({
  paidOn: isoDate,
  /** USD account the money left from (optional — only for account balances). */
  accountId: optUuid,
});
