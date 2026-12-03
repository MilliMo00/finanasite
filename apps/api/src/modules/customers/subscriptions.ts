import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { subscriptionEndSchema, subscriptionInputSchema, SUBSCRIPTION_STATUSES } from '@metra/shared';
import { todayISO } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import { customers, products, subscriptions } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { badRequest, conflict } from '../../lib/errors';
import { ENDED_STATUSES, syncCustomerStatus } from './spans';

const idParam = z.object({ id: z.string().uuid() });
type Sub = typeof subscriptions.$inferSelect;

async function buildSubscription(tx: Tx, org: string, body: unknown) {
  const input = subscriptionInputSchema.parse(body);
  await assertInOrg(tx, customers, input.customerId, org, 'customerId');
  await assertInOrg(tx, products, input.productId, org, 'productId');
  await assertAsset(tx, org, input.currency);
  const ended = (ENDED_STATUSES as readonly string[]).includes(input.status);
  // A future end date on a running subscription = "cancels at period end"; a past one means it has ended.
  if (!ended && input.endedOn && input.endedOn <= todayISO()) {
    throw badRequest('This subscription has already ended: set its status to Cancelled or Expired', { status: ['Does not match the end date'] });
  }
  return {
    customerId: input.customerId, productId: input.productId, amount: input.amount, currency: input.currency,
    billingInterval: input.billingInterval, customIntervalDays: input.billingInterval === 'custom' ? input.customIntervalDays ?? null : null,
    status: input.status, startedOn: input.startedOn, trialEndsOn: input.trialEndsOn ?? null, currentPeriodEnd: input.currentPeriodEnd ?? null,
    // Ending a subscription without a date means "as of today".
    endedOn: input.endedOn ?? (ended ? todayISO() : null),
    cancelledOn: input.cancelledOn ?? (input.status === 'cancelled' ? todayISO() : null),
    notes: input.notes ?? null,
  };
}

export default async function subscriptionRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  app.get('/', async (req) => {
    const q = z.object({ customerId: z.string().uuid().optional(), productId: z.string().uuid().optional(), status: z.enum(SUBSCRIPTION_STATUSES).optional() }).parse(req.query);
    const conds: SQL[] = [eq(subscriptions.organizationId, req.auth!.organizationId), isNull(subscriptions.deletedAt)];
    if (q.customerId) conds.push(eq(subscriptions.customerId, q.customerId));
    if (q.productId) conds.push(eq(subscriptions.productId, q.productId));
    if (q.status) conds.push(eq(subscriptions.status, q.status));
    const rows = await db.select({ s: subscriptions, customerName: customers.name, productName: products.name }).from(subscriptions)
      .leftJoin(customers, eq(customers.id, subscriptions.customerId))
      .leftJoin(products, eq(products.id, subscriptions.productId))
      .where(and(...conds)).orderBy(desc(subscriptions.startedOn)).limit(1000);
    return rows.map((r) => ({ ...r.s, customerName: r.customerName, productName: r.productName }));
  });

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const row = await db.transaction(async (tx) => {
      const values = await buildSubscription(tx, org, req.body);
      const created = await insertAudited<Sub>(tx, subscriptions, { ...values, organizationId: org, createdBy: req.auth!.userId }, ctx, 'subscription');
      await syncCustomerStatus(tx, org, created.customerId, ctx);
      return created;
    });
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const before = await getOr404<Sub>(tx, subscriptions, id, org, 'Subscription');
      const values = await buildSubscription(tx, org, req.body);
      const row = await updateAudited<Sub>(tx, subscriptions, before, values, ctx, 'subscription');
      await syncCustomerStatus(tx, org, row.customerId, ctx);
      if (before.customerId !== row.customerId) await syncCustomerStatus(tx, org, before.customerId, ctx);
      return row;
    });
  });

  /** Cancel / expire / pause: it stops counting toward MRR from `endedOn` (default today). */
  app.post('/:id/end', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = subscriptionEndSchema.parse(req.body ?? {});
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const before = await getOr404<Sub>(tx, subscriptions, id, org, 'Subscription');
      if ((ENDED_STATUSES as readonly string[]).includes(before.status)) throw conflict(`This subscription is already ${before.status}`);
      const endedOn = input.endedOn ?? todayISO();
      if (endedOn < before.startedOn) throw badRequest('End date is before the start date', { endedOn: ['Before the start date'] });
      const row = await updateAudited<Sub>(tx, subscriptions, before, {
        status: input.status, endedOn, cancelledOn: input.status === 'cancelled' ? todayISO() : before.cancelledOn,
      }, ctx, 'subscription');
      await syncCustomerStatus(tx, org, row.customerId, ctx);
      return row;
    });
  });

  /** Resume a paused or cancelled subscription (or undo a cancellation). */
  app.post('/:id/resume', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const before = await getOr404<Sub>(tx, subscriptions, id, org, 'Subscription');
      if (!(ENDED_STATUSES as readonly string[]).includes(before.status)) throw conflict('This subscription is not ended');
      const row = await updateAudited<Sub>(tx, subscriptions, before, { status: 'active', endedOn: null, cancelledOn: null }, ctx, 'subscription');
      await syncCustomerStatus(tx, org, row.customerId, ctx);
      return row;
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    await db.transaction(async (tx) => {
      const before = await getOr404<Sub>(tx, subscriptions, id, org, 'Subscription');
      await softDeleteAudited(tx, subscriptions, before, ctx, 'subscription');
      await syncCustomerStatus(tx, org, before.customerId, ctx);
    });
    return { ok: true };
  });
}
