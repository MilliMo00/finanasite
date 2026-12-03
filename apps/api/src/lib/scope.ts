import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { assets } from '../db/schema';
import { badRequest, notFound } from './errors';

/* eslint-disable @typescript-eslint/no-explicit-any */
type OrgTable = any;

/**
 * Ensure a referenced id belongs to the organization (and is not soft-deleted).
 * Prevents linking records across organizations via crafted ids.
 */
export async function assertInOrg<T = Record<string, unknown>>(
  db: DbOrTx, table: OrgTable, id: string | null | undefined, orgId: string, field: string,
): Promise<T | null> {
  if (!id) return null;
  const conds = [eq(table.id, id), eq(table.organizationId, orgId)];
  if (table.deletedAt) conds.push(isNull(table.deletedAt));
  const [row] = await (db as any).select().from(table).where(and(...conds)).limit(1);
  if (!row) throw badRequest(`Invalid ${field}`, { [field]: ['Not found'] });
  return row as T;
}

/** Load a record of this organization or 404. */
export async function getOr404<T = Record<string, unknown>>(
  db: DbOrTx, table: OrgTable, id: string, orgId: string, what: string,
): Promise<T> {
  const conds = [eq(table.id, id), eq(table.organizationId, orgId)];
  if (table.deletedAt) conds.push(isNull(table.deletedAt));
  const [row] = await (db as any).select().from(table).where(and(...conds)).limit(1);
  if (!row) throw notFound(what);
  return row as T;
}

export async function assertAsset(db: DbOrTx, orgId: string, code: string, field = 'currency') {
  const [a] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.organizationId, orgId), eq(sql`upper(${assets.code})`, code.toUpperCase())))
    .limit(1);
  if (!a || !a.isActive) {
    throw badRequest(`Unknown currency ${code}`, { [field]: [`${code} is not configured. Add it in Settings → Currencies.`] });
  }
  return a;
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
