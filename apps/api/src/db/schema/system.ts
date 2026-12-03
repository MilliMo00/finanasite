import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { pk, timestamps } from './_helpers';
import {
  auditAction, importBatchStatus, integrationProvider, integrationStatus, recordSource, syncRunStatus,
} from './enums';
import { createdByRef, orgRef } from './_org';
import { organizations, users } from './core';

/** Append-only audit trail (UPDATE/DELETE blocked by a DB trigger). */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: pk(),
    organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: auditAction('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_org_entity_idx').on(t.organizationId, t.entityType, t.entityId),
    index('audit_org_created_idx').on(t.organizationId, t.createdAt),
  ],
);

/** One row per org × provider. Credentials are never stored in plain text. */
export const integrations = pgTable(
  'integrations',
  {
    id: pk(),
    organizationId: orgRef(),
    provider: integrationProvider('provider').notNull(),
    status: integrationStatus('status').notNull().default('not_connected'),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    encryptedCredentials: text('encrypted_credentials'),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastError: text('last_error'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [uniqueIndex('integrations_org_provider_uq').on(t.organizationId, t.provider)],
);

export const integrationSyncRuns = pgTable(
  'integration_sync_runs',
  {
    id: pk(),
    organizationId: orgRef(),
    integrationId: uuid('integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
    status: syncRunStatus('status').notNull().default('running'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    stats: jsonb('stats').$type<Record<string, number>>().notNull().default({}),
    error: text('error'),
  },
  (t) => [index('sync_runs_integration_idx').on(t.integrationId, t.startedAt)],
);

export const importBatches = pgTable('import_batches', {
  id: pk(),
  organizationId: orgRef(),
  source: recordSource('source').notNull(),
  entityType: text('entity_type').notNull(),
  fileName: text('file_name'),
  status: importBatchStatus('status').notNull().default('pending'),
  totalRows: integer('total_rows').notNull().default(0),
  importedRows: integer('imported_rows').notNull().default(0),
  skippedRows: integer('skipped_rows').notNull().default(0),
  errorRows: integer('error_rows').notNull().default(0),
  errors: jsonb('errors').$type<Array<{ row: number; message: string }>>().notNull().default([]),
  createdBy: createdByRef(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  ...timestamps(),
});

/**
 * Registry of every externally-sourced record (CSV or API). The unique key guarantees an
 * external record is imported at most once per org/source/entity type.
 */
export const importedRecords = pgTable(
  'imported_records',
  {
    id: pk(),
    organizationId: orgRef(),
    source: recordSource('source').notNull(),
    entityType: text('entity_type').notNull(),
    externalId: text('external_id').notNull(),
    entityId: uuid('entity_id').notNull(),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id, { onDelete: 'set null' }),
    payloadHash: text('payload_hash'),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('imported_records_uq').on(t.organizationId, t.source, t.entityType, t.externalId)],
);
