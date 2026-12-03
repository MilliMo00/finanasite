import { and, eq } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { diff, writeAudit, type AuditContext } from './audit';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Insert one row and record a `create` audit entry in the same transaction. */
export async function insertAudited<T>(tx: DbOrTx, table: any, values: Record<string, unknown>, ctx: AuditContext, entityType: string): Promise<T> {
  const [row] = await (tx as any).insert(table).values(values).returning();
  await writeAudit(tx, ctx, { action: 'create', entityType, entityId: row.id, after: row });
  return row as T;
}

/** Update one org-scoped row and record only the changed fields. */
export async function updateAudited<T>(
  tx: DbOrTx, table: any, before: Record<string, any>, values: Record<string, unknown>, ctx: AuditContext, entityType: string,
): Promise<T> {
  const [row] = await (tx as any)
    .update(table)
    .set(values)
    .where(and(eq(table.id, before.id), eq(table.organizationId, ctx.organizationId)))
    .returning();
  const d = diff(before, row);
  if (d.changed) await writeAudit(tx, ctx, { action: 'update', entityType, entityId: row.id, before: d.before, after: d.after });
  return row as T;
}

/** Soft delete: the row stays in the database (deleted_at set) and the full record is audited. */
export async function softDeleteAudited(tx: DbOrTx, table: any, before: Record<string, any>, ctx: AuditContext, entityType: string) {
  await (tx as any)
    .update(table)
    .set({ deletedAt: new Date() })
    .where(and(eq(table.id, before.id), eq(table.organizationId, ctx.organizationId)));
  await writeAudit(tx, ctx, { action: 'delete', entityType, entityId: before.id, before });
}
