import type { AuditAction } from '@metra/shared';
import type { DbOrTx } from '../db/client';
import { auditLogs } from '../db/schema';

export interface AuditContext {
  organizationId: string | null;
  userId: string | null;
  ip?: string | null;
}

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}

const SECRET_KEYS = new Set(['passwordHash', 'password', 'encryptedCredentials', 'token']);

/** Strip secrets and make values JSON-safe (Dates → ISO strings). */
function sanitize(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  return JSON.parse(
    JSON.stringify(value, (k, v) => (SECRET_KEYS.has(k) ? '[redacted]' : v)),
  );
}

/** Write an audit entry. Call inside the same transaction as the change it records. */
export async function writeAudit(db: DbOrTx, ctx: AuditContext, entry: AuditEntry) {
  await db.insert(auditLogs).values({
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    before: sanitize(entry.before),
    after: sanitize(entry.after),
    metadata: entry.metadata ?? null,
    ip: ctx.ip ?? null,
  });
}

/** Only the fields that changed, for compact update entries. */
export function diff<T extends Record<string, unknown>>(before: T, after: T) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (key === 'updatedAt') continue;
    const bv = before[key] instanceof Date ? (before[key] as Date).toISOString() : before[key];
    const av = after[key] instanceof Date ? (after[key] as Date).toISOString() : after[key];
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      b[key] = bv;
      a[key] = av;
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}
