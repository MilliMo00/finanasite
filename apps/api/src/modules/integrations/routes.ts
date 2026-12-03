import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client';
import type { Config } from '../../config';
import { integrations, integrationSyncRuns } from '../../db/schema';
import { integrationRegistry } from '../../integrations/registry';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { updateAudited } from '../../lib/audited';
import { badRequest, notFound } from '../../lib/errors';
import { open, seal } from '../../lib/secretbox';
import { checkKey, TribitError } from '../../integrations/tribit/client';
import { handleTribitPostback, runTribitSync, settingsOf, type TribitCredentials, type TribitSettings } from '../../integrations/tribit/sync';
import { fetchExport, METRA_DEFAULT_URL, MetraError } from '../../integrations/metra-ai/client';
import { metraSettingsOf, runMetraSync, type MetraCredentials, type MetraSettings } from '../../integrations/metra-ai/sync';

type Integration = typeof integrations.$inferSelect;

const tribitInput = z.object({
  apiKey: z.string().trim().max(500).optional().default(''),
  shopId: z.string().trim().max(200).optional().default(''),
  secretKey: z.string().trim().max(500).optional().default(''),
  syncFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  includeTest: z.boolean().default(false),
});

const metraInput = z.object({
  baseUrl: z.string().trim().url().max(300).optional().default(METRA_DEFAULT_URL),
  token: z.string().trim().max(500).optional().default(''),
  syncFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
});

export default async function integrationRoutes(app: FastifyInstance, { db, config }: { db: Db; config: Config }) {
  app.addHook('preHandler', app.requireAuth);
  const admin = { preHandler: app.requireRole('owner', 'admin') };
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };
  const publicUrl = (config.PUBLIC_URL ?? config.WEB_ORIGIN).replace(/\/$/, '');

  const getRow = async (org: string, provider: 'tribit' | 'metra_ai') => {
    const [row] = await db.select().from(integrations).where(and(eq(integrations.organizationId, org), eq(integrations.provider, provider))).limit(1);
    if (!row) throw notFound('Integration');
    return row;
  };

  app.get('/', async (req) => {
    const rows = await db.select().from(integrations).where(eq(integrations.organizationId, req.auth!.organizationId));
    return Promise.all(rows.map(async (r) => {
      const adapter = integrationRegistry[r.provider];
      const s = r.provider === 'tribit' ? (settingsOf(r) as Partial<TribitSettings>) : {};
      const [lastRun] = await db.select().from(integrationSyncRuns).where(eq(integrationSyncRuns.integrationId, r.id)).orderBy(desc(integrationSyncRuns.startedAt)).limit(1);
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
        hasCredentials: !!r.encryptedCredentials,
        settings: r.provider === 'metra_ai'
          ? (r.encryptedCredentials ? { syncFrom: metraSettingsOf(r).syncFrom, baseUrl: metraSettingsOf(r).baseUrl } : null)
          : s.webhookId ? { syncFrom: s.syncFrom, includeTest: !!s.includeTest, webhookUrl: `${publicUrl}/api/webhooks/tribit/${s.webhookId}` } : null,
        lastRun: lastRun ? { status: lastRun.status, startedAt: lastRun.startedAt, finishedAt: lastRun.finishedAt, stats: lastRun.stats, error: lastRun.error } : null,
      };
    }));
  });

  /** Connect TriBit or change its settings. Keys left empty keep the stored ones. */
  app.put('/tribit', admin, async (req) => {
    const org = req.auth!.organizationId;
    const input = tribitInput.parse(req.body);
    const row = await getRow(org, 'tribit');
    const stored = row.encryptedCredentials ? (open(config.INTEGRATIONS_SECRET, row.encryptedCredentials) as unknown as TribitCredentials) : null;
    const creds: TribitCredentials = {
      apiKey: input.apiKey || stored?.apiKey || '',
      shopId: input.shopId || stored?.shopId || '',
      secretKey: input.secretKey || stored?.secretKey || '',
    };
    const missing = Object.fromEntries((['apiKey', 'shopId', 'secretKey'] as const).filter((k) => !creds[k]).map((k) => [k, ['Required']]));
    if (Object.keys(missing).length) throw badRequest('Enter all three TriBit keys', missing);
    if (input.apiKey) {
      try { await checkKey(creds.apiKey); } catch (e) {
        throw badRequest(e instanceof TribitError ? e.message : 'Could not reach TriBit', { apiKey: ['Not accepted by TriBit'] });
      }
    }
    const prev = settingsOf(row) as Partial<TribitSettings>;
    const settings: TribitSettings = { webhookId: prev.webhookId ?? randomBytes(18).toString('base64url'), syncFrom: input.syncFrom, includeTest: input.includeTest };
    const resync = prev.syncFrom !== input.syncFrom || prev.includeTest !== input.includeTest;
    return db.transaction(async (tx) => {
      const updated = await updateAudited<Integration>(tx, integrations, row, {
        encryptedCredentials: seal(config.INTEGRATIONS_SECRET, { ...creds }),
        config: settings,
        status: 'connected',
        connectedAt: row.connectedAt ?? new Date(),
        // A new start date or test-mode choice means reading the history again.
        lastSyncedAt: resync ? null : row.lastSyncedAt,
        lastError: null,
        lastErrorAt: null,
      }, auditCtx(req), 'integration');
      return { ok: true, status: updated.status };
    });
  });

  app.post('/tribit/sync', write, async (req) => {
    const row = await getRow(req.auth!.organizationId, 'tribit');
    try {
      return await runTribitSync(db, config, row.id);
    } catch (e) {
      throw badRequest((e as Error).message);
    }
  });

  app.get('/tribit/runs', async (req) => {
    const row = await getRow(req.auth!.organizationId, 'tribit');
    return db.select().from(integrationSyncRuns).where(eq(integrationSyncRuns.integrationId, row.id)).orderBy(desc(integrationSyncRuns.startedAt)).limit(20);
  });

  /** Connect METRA AI or change its settings. An empty token keeps the stored one. */
  app.put('/metra_ai', admin, async (req) => {
    const org = req.auth!.organizationId;
    const input = metraInput.parse(req.body);
    const row = await getRow(org, 'metra_ai');
    const stored = row.encryptedCredentials ? (open(config.INTEGRATIONS_SECRET, row.encryptedCredentials) as unknown as MetraCredentials) : null;
    const token = input.token || stored?.token || '';
    if (!token) throw badRequest('Enter the METRA AI export token', { token: ['Required'] });
    if (input.token || metraSettingsOf(row)?.baseUrl !== input.baseUrl) {
      const today = new Date().toISOString().slice(0, 10);
      const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      try { await fetchExport(input.baseUrl, token, today, tomorrow); } catch (e) {
        throw badRequest(e instanceof MetraError ? e.message : 'Could not reach METRA AI', { token: ['Not accepted by METRA AI'] });
      }
    }
    const prev = metraSettingsOf(row) as Partial<MetraSettings>;
    const settings: MetraSettings = { baseUrl: input.baseUrl, syncFrom: input.syncFrom };
    const resync = prev?.syncFrom !== input.syncFrom || prev?.baseUrl !== input.baseUrl;
    return db.transaction(async (tx) => {
      const updated = await updateAudited<Integration>(tx, integrations, row, {
        encryptedCredentials: seal(config.INTEGRATIONS_SECRET, { token }),
        config: settings,
        status: 'connected',
        connectedAt: row.connectedAt ?? new Date(),
        lastSyncedAt: resync ? null : row.lastSyncedAt,
        lastError: null,
        lastErrorAt: null,
      }, auditCtx(req), 'integration');
      return { ok: true, status: updated.status };
    });
  });

  app.post('/metra_ai/sync', write, async (req) => {
    const row = await getRow(req.auth!.organizationId, 'metra_ai');
    try {
      return await runMetraSync(db, config, row.id);
    } catch (e) {
      throw badRequest((e as Error).message);
    }
  });

  app.delete('/metra_ai', admin, async (req) => {
    const row = await getRow(req.auth!.organizationId, 'metra_ai');
    await db.transaction((tx) => updateAudited(tx, integrations, row, {
      encryptedCredentials: null, status: 'not_connected', connectedAt: null, lastError: null, lastErrorAt: null,
    }, auditCtx(req), 'integration'));
    return { ok: true };
  });

  /** Disconnect: forget the keys. Imported records stay. */
  app.delete('/tribit', admin, async (req) => {
    const row = await getRow(req.auth!.organizationId, 'tribit');
    await db.transaction((tx) => updateAudited(tx, integrations, row, {
      encryptedCredentials: null, status: 'not_connected', connectedAt: null, lastError: null, lastErrorAt: null,
    }, auditCtx(req), 'integration'));
    return { ok: true };
  });
}

/** Public webhook endpoints. No session, no CSRF header: each provider's own signature is checked instead. */
export async function webhookRoutes(app: FastifyInstance, { db, config }: { db: Db; config: Config }) {
  // TriBit can send the POSTBACK as JSON or as application/x-www-form-urlencoded.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 1_000_000 }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.post('/tribit/:webhookId', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { webhookId } = z.object({ webhookId: z.string().min(10).max(64) }).parse(req.params);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const r = await handleTribitPostback(db, config, webhookId, body);
      if (r.status !== 200) req.log.warn({ webhookId, status: r.status }, `TriBit postback rejected: ${r.message}`);
      return reply.code(r.status).send({ message: r.message });
    } catch (e) {
      req.log.error(e, 'TriBit postback failed');
      return reply.code(502).send({ message: 'Could not process the postback' });
    }
  });
}
