import { z } from 'zod';

/** Decimal amount transported as a string to avoid float rounding. */
export const decimalString = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^-?\d+(\.\d+)?$/.test(v), 'Must be a number');

export const positiveDecimalString = decimalString.refine((v) => !v.startsWith('-'), 'Must be positive');

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const currencyCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/);
export const uuid = z.string().uuid();
export const optionalText = (max = 2000) => z.string().trim().max(max).optional().nullable();

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
