import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { integrations } from '../../db/schema';
import { integrationRegistry } from '../../integrations/registry';

export default async function integrationRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);

  app.get('/', async (req) => {
    const rows = await db.select().from(integrations).where(eq(integrations.organizationId, req.auth!.organizationId));
    return rows.map((r) => {
      const adapter = integrationRegistry[r.provider];
      return {
        id: r.id,
        provider: r.provider,
        displayName: adapter.displayName,
        description: adapter.description,
        capabilities: adapter.capabilities,
        implemented: adapter.implemented,
        status: r.status,
        connectedAt: r.connectedAt,
        lastSyncedAt: r.lastSyncedAt,
        lastError: r.lastError,
        lastErrorAt: r.lastErrorAt,
      };
    });
  });
}
