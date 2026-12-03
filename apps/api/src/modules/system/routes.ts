import type { FastifyInstance } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { auditLogs, users } from '../../db/schema';

export default async function systemRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get('/health', async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });

  /** Recent audit history for the organization (optionally for one entity). */
  app.get('/audit-logs', { preHandler: app.requireRole('owner', 'admin') }, async (req) => {
    const q = z
      .object({
        entityType: z.string().max(64).optional(),
        entityId: z.string().max(64).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query);
    const conds = [eq(auditLogs.organizationId, req.auth!.organizationId)];
    if (q.entityType) conds.push(eq(auditLogs.entityType, q.entityType));
    if (q.entityId) conds.push(eq(auditLogs.entityId, q.entityId));
    return db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        before: auditLogs.before,
        after: auditLogs.after,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
        userName: users.fullName,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(and(...conds))
      .orderBy(desc(auditLogs.createdAt))
      .limit(q.limit);
  });
}
