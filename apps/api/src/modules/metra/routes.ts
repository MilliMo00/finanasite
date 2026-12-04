import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isoDate, positiveDecimalString } from '@metra/shared';
import type { Db } from '../../db/client';
import { metraAiUsageDaily, metraSpendDaily, metraTopups } from '../../db/schema';
import { badRequest } from '../../lib/errors';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { openRouterAccount, openRouterSummary, reconcileOpenRouter } from '../../integrations/metra-ai/aiCost';
import { createTransfer } from '../finance/accounts';
import { buildMetraAnalytics } from './analytics';
import { buildMetraUsers } from './users';
import { monthList } from '../reports/statements';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Raw METRA AI data for a period (`from` inclusive, `to` exclusive; default the last 30 days).
 * Sums come from the database as decimal strings. TriBit holds the money; this is what it was
 * spent on and what the AI cost.
 */
export default async function metraRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);

  /** Department analytics + profit split by month. `from`/`to` are YYYY-MM (default: last 6 months incl. the current one). */
  app.get('/analytics', async (req) => {
    const ym = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
    const q = z.object({ from: ym.optional(), to: ym.optional() }).parse(req.query);
    const now = new Date();
    const to = q.to ?? now.toISOString().slice(0, 7);
    const from = q.from ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString().slice(0, 7);
    if (from > to) throw badRequest('Choose a valid period (from must be before to)');
    if (monthList(from, to).length > 36) throw badRequest('Choose at most 36 months');
    return buildMetraAnalytics(db, req.auth!.organizationId, from, to);
  });
  /** METRA users: total / active / returning, who uses CRM and Content, connections, models, the user list. */
  app.get('/users', async (req) => buildMetraUsers(db, req.auth!.organizationId));

  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  /** OpenRouter prepaid balance: what is left, how fast it goes, what the CRM markup earned. */
  app.get('/openrouter', async (req) => openRouterSummary(db, req.auth!.organizationId));

  /** Enter the balance OpenRouter shows now; usage and top-ups keep counting from it. */
  app.post('/openrouter/reconcile', write, async (req) => {
    const { balance } = z.object({ balance: z.string().trim().regex(/^-?\d+(\.\d+)?$/, 'Enter a number') }).parse(req.body);
    const org = req.auth!.organizationId;
    await db.transaction((tx) => reconcileOpenRouter(tx, org, balance, auditCtx(req)));
    return openRouterSummary(db, org);
  });

  /** Top-up = a transfer from one of your accounts into the OpenRouter account (not an expense: the cost is the usage). */
  app.post('/openrouter/topup', write, async (req, reply) => {
    const amount = positiveDecimalString.refine((v) => Number(v) > 0, 'Must be greater than 0');
    const input = z.object({ occurredOn: isoDate, fromAccountId: z.string().uuid(), amount, amountReceived: amount.optional().nullable(), notes: z.string().trim().max(2000).optional().nullable() }).parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      const acc = await openRouterAccount(tx, org, auditCtx(req));
      return createTransfer(tx, org, {
        occurredOn: input.occurredOn, fromAccountId: input.fromAccountId, toAccountId: acc!.id,
        amountSent: input.amount, amountReceived: input.amountReceived ?? null, notes: input.notes ?? 'OpenRouter top-up',
      }, req);
    });
    return reply.code(201).send(row);
  });

  app.get('/', async (req) => {
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
    const to = q.to ?? iso(new Date(Date.now() + DAY));
    const from = q.from ?? iso(new Date(Date.parse(`${to}T00:00:00Z`) - 30 * DAY));
    if (from >= to) throw badRequest('Choose a valid period (from must be before to)');
    const org = req.auth!.organizationId;
    const fromTs = new Date(`${from}T00:00:00Z`), toTs = new Date(`${to}T00:00:00Z`);
    const spendWhere = and(eq(metraSpendDaily.organizationId, org), gte(metraSpendDaily.day, from), lt(metraSpendDaily.day, to));
    const aiWhere = and(eq(metraAiUsageDaily.organizationId, org), gte(metraAiUsageDaily.day, from), lt(metraAiUsageDaily.day, to));
    const topWhere = and(eq(metraTopups.organizationId, org), gte(metraTopups.occurredAt, fromTs), lt(metraTopups.occurredAt, toTs));

    const [topupTotal] = await db.select({
      count: sql<number>`count(*)::int`, amountUsd: sql<string>`coalesce(sum(${metraTopups.amountUsd}), 0)::text`,
      customers: sql<number>`count(distinct ${metraTopups.metraUserId})::int`,
    }).from(metraTopups).where(topWhere);
    const spendByKind = await db.select({
      kind: metraSpendDaily.kind,
      amountUsd: sql<string>`sum(${metraSpendDaily.amountUsd})::text`,
      transactions: sql<number>`sum(${metraSpendDaily.transactions})::int`,
    }).from(metraSpendDaily).where(spendWhere).groupBy(metraSpendDaily.kind).orderBy(desc(sql`sum(${metraSpendDaily.amountUsd})`));
    const spendDaily = await db.select({
      day: metraSpendDaily.day, kind: metraSpendDaily.kind, amountUsd: sql<string>`${metraSpendDaily.amountUsd}::text`,
    }).from(metraSpendDaily).where(spendWhere).orderBy(metraSpendDaily.day, metraSpendDaily.kind);
    const aiByModel = await db.select({
      surface: metraAiUsageDaily.surface, model: metraAiUsageDaily.model,
      calls: sql<number | null>`sum(${metraAiUsageDaily.calls})::int`,
      tokens: sql<number | null>`sum(${metraAiUsageDaily.tokens})::bigint`,
      costUsd: sql<string>`sum(${metraAiUsageDaily.costUsd})::text`,
    }).from(metraAiUsageDaily).where(aiWhere)
      .groupBy(metraAiUsageDaily.surface, metraAiUsageDaily.model)
      .orderBy(metraAiUsageDaily.surface, desc(sql`sum(${metraAiUsageDaily.costUsd})`));
    const topups = await db.select({
      id: metraTopups.externalId, email: metraTopups.email, amountUsd: sql<string>`${metraTopups.amountUsd}::text`,
      occurredAt: metraTopups.occurredAt, invoiceId: metraTopups.invoiceId, orderId: metraTopups.orderId,
    }).from(metraTopups).where(topWhere).orderBy(desc(metraTopups.occurredAt)).limit(500);

    return {
      from, to,
      topups: { ...topupTotal, items: topups },
      spendByKind, spendDaily,
      aiByModel: aiByModel.map((r) => ({ ...r, tokens: r.tokens === null ? null : Number(r.tokens) })),
    };
  });
}
