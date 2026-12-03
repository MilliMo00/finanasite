import { numeric, timestamp, uuid, text } from 'drizzle-orm/pg-core';
import { recordSource } from './enums';

/** Original-currency amounts: wide enough for 18-decimal crypto assets (ETH). */
export const amountCol = (name: string) => numeric(name, { precision: 38, scale: 18 });
/** Exchange rate: units of reporting currency per one unit of the original currency. */
export const rateCol = (name: string) => numeric(name, { precision: 38, scale: 18 });
/** Reporting-currency (USD) amounts. */
export const reportingCol = (name: string) => numeric(name, { precision: 20, scale: 4 });

export const pk = () => uuid('id').primaryKey().defaultRandom();

export const timestamps = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const softDelete = () => ({
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/** Provenance columns required on every financial record (spec §2). */
export const provenance = () => ({
  source: recordSource('source').notNull().default('manual'),
  /** Id of the record in the source system (CSV row key, API id). Unique per org+source when present. */
  externalId: text('external_id'),
  importBatchId: uuid('import_batch_id'),
});

/** Percentage 0–100 with 4 decimals (partner shares, retained share). */
export const percentCol = (name: string) => numeric(name, { precision: 9, scale: 4 });
