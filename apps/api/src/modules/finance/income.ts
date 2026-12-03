import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { listQuerySchema, paymentInputSchema, refundInputSchema, RECORD_SOURCES } from '@metra/shared';
import { Decimal } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import { categories, customers, financialAccounts, payments, products, subscriptions } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { resolveFxRate } from '../../lib/fx';
import { badRequest, conflict } from '../../lib/errors';
import type { AuditContext } from '../../lib/audit';

const idParam = z.object({ id: z.string().uuid() });
type Payment = typeof payments.$inferSelect;
type Account = typeof financialAccounts.$inferSelect;

/** Validate references and compute USD values for a payment. Shared by forms, CSV import and crypto. */
export async function buildPayment(tx: Tx, org: string, raw: unknown) {
  const input = paymentInputSchema.parse(raw);
  if (input.status === 'refunded' || input.status === 'partially_refunded') {
    throw badRequest('Refund statuses are set automatically when you record a refund', { status: ['Use "Refund" instead'] });
  }
  await assertAsset(tx, org, input.currency);
  await assertInOrg(tx, customers, input.customerId, org, 'customerId');
  await assertInOrg(tx, products, input.productId, org, 'productId');
  await assertInOrg(tx, subscriptions, input.subscriptionId, org, 'subscriptionId');
  const cat = await assertInOrg<typeof categories.$inferSelect>(tx, categories, input.categoryId, org, 'categoryId');
  if (cat && cat.kind !== 'income') throw badRequest('Choose an income category', { categoryId: ['Not an income category'] });
  const account = await assertInOrg<Account>(tx, financialAccounts, input.accountId, org, 'accountId');
  if (account && account.currency !== input.currency) {
    throw badRequest('Currency must match the account', { accountId: [`${account.name} holds ${account.currency}`] });
  }
  const fxRate = await resolveFxRate(tx, org, input.currency, input.occurredOn, input.fxRate);
  const amountUsd = new Decimal(input.amount).times(fxRate).toFixed(4);
  const feeUsd = input.feeUsd ?? '0';
  if (new Decimal(feeUsd).gt(amountUsd)) throw badRequest('Fee is larger than the payment', { feeUsd: ['Too large'] });
  return {
    occurredOn: input.occurredOn,
    customerId: input.customerId ?? null,
    productId: input.productId ?? null,
    subscriptionId: input.subscriptionId ?? null,
    categoryId: input.categoryId ?? null,
    description: input.description ?? null,
    amount: input.amount,
    currency: input.currency,
    fxRate,
    amountUsd,
    feeUsd,
    paymentMethod: input.paymentMethod ?? null,
    status: input.status,
    accountId: input.accountId ?? null,
    transactionReference: input.transactionReference ?? null,
    notes: input.notes ?? null,
  };
}

/** Total refunded (original currency) for a payment, excluding one refund row if given. */
async function refundedTotal(tx: Tx, paymentId: string, excludeId?: string) {
  const [r] = await tx.execute<{ total: string }>(sql`
    select coalesce(sum(amount), 0)::text as total from payments
     where refund_of_payment_id = ${paymentId} and kind = 'refund' and deleted_at is null and status = 'completed'
       ${excludeId ? sql`and id <> ${excludeId}` : sql``}`);
  return new Decimal(r!.total);
}

/** Recompute an original payment's status from its refunds. */
export async function syncRefundStatus(tx: Tx, paymentId: string, ctx: AuditContext) {
  const [orig] = await tx.select().from(payments).where(eq(payments.id, paymentId));
  if (!orig || orig.kind !== 'payment') return;
  const refunded = await refundedTotal(tx, paymentId);
  const next = refunded.isZero() ? 'completed' : refunded.gte(orig.amount) ? 'refunded' : 'partially_refunded';
  if (orig.status !== next && ['completed', 'refunded', 'partially_refunded'].includes(orig.status)) {
    await updateAudited(tx, payments, orig, { status: next }, ctx, 'payment');
  }
}

export async function createRefund(tx: Tx, org: string, original: Payment, raw: unknown, ctx: AuditContext, userId: string | null) {
  const input = refundInputSchema.parse(raw);
  if (original.kind !== 'payment') throw badRequest('Only payments can be refunded');
  // Serialise concurrent refunds of the same payment.
  await tx.execute(sql`select 1 from payments where id = ${original.id} for update`);
  if (!['completed', 'partially_refunded'].includes(original.status)) {
    throw badRequest('Only completed payments can be refunded');
  }
  if (input.occurredOn < original.occurredOn) throw badRequest('Refund date is before the payment', { occurredOn: ['Too early'] });
  const remaining = new Decimal(original.amount).minus(await refundedTotal(tx, original.id));
  if (new Decimal(input.amount).gt(remaining)) {
    throw badRequest('Refund exceeds the amount still refundable', { amount: [`At most ${remaining.toFixed()} ${original.currency}`] });
  }
  const account = await assertInOrg<Account>(tx, financialAccounts, input.accountId ?? original.accountId, org, 'accountId');
  if (account && account.currency !== original.currency) {
    throw badRequest('Currency must match the account', { accountId: [`${account.name} holds ${account.currency}`] });
  }
  const fxRate = await resolveFxRate(tx, org, original.currency, input.occurredOn, input.fxRate ?? original.fxRate);
  const refund = await insertAudited<Payment>(tx, payments, {
    organizationId: org,
    kind: 'refund',
    refundOfPaymentId: original.id,
    occurredOn: input.occurredOn,
    customerId: original.customerId,
    productId: original.productId,
    subscriptionId: original.subscriptionId,
    categoryId: original.categoryId,
    description: `Refund: ${original.description ?? 'payment'}`,
    amount: input.amount,
    currency: original.currency,
    fxRate,
    amountUsd: new Decimal(input.amount).times(fxRate).toFixed(4),
    paymentMethod: original.paymentMethod,
    status: 'completed',
    accountId: account?.id ?? null,
    notes: input.notes ?? null,
    createdBy: userId,
  }, ctx, 'payment');
  await syncRefundStatus(tx, original.id, ctx);
  return refund;
}

export default async function incomeRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  app.get('/', async (req) => {
    const q = listQuerySchema.parse(req.query);
    const org = req.auth!.organizationId;
    const conds: SQL[] = [eq(payments.organizationId, org), isNull(payments.deletedAt)];
    if (q.from) conds.push(sql`${payments.occurredOn} >= ${q.from}`);
    if (q.to) conds.push(sql`${payments.occurredOn} <= ${q.to}`);
    if (q.status) conds.push(q.status === 'refund' ? eq(payments.kind, 'refund') : sql`${payments.status} = ${q.status}`);
    if (q.categoryId) conds.push(eq(payments.categoryId, q.categoryId));
    if (q.accountId) conds.push(eq(payments.accountId, q.accountId));
    if (q.source && (RECORD_SOURCES as readonly string[]).includes(q.source)) conds.push(sql`${payments.source} = ${q.source}`);
    if (q.q) {
      const like = `%${q.q}%`;
      conds.push(or(ilike(payments.description, like), ilike(payments.transactionReference, like), ilike(customers.name, like), ilike(customers.email, like), ilike(products.name, like))!);
    }
    const where = and(...conds);
    const base = db
      .select({
        payment: payments,
        customerName: customers.name,
        productName: products.name,
        categoryName: categories.name,
        accountName: financialAccounts.name,
        refundedAmount: sql<string>`(select coalesce(sum(r.amount),0)::text from payments r where r.refund_of_payment_id = ${payments.id} and r.deleted_at is null and r.status = 'completed')`,
      })
      .from(payments)
      .leftJoin(customers, eq(customers.id, payments.customerId))
      .leftJoin(products, eq(products.id, payments.productId))
      .leftJoin(categories, eq(categories.id, payments.categoryId))
      .leftJoin(financialAccounts, eq(financialAccounts.id, payments.accountId))
      .where(where);

    const [rows, [agg]] = await Promise.all([
      base.orderBy(desc(payments.occurredOn), desc(payments.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize),
      db
        .select({
          total: sql<number>`count(*)::int`,
          revenueUsd: sql<string>`coalesce(sum(case when ${payments.kind} = 'refund' and ${payments.status} = 'completed' then -${payments.amountUsd}
                                    when ${payments.kind} = 'payment' and ${payments.status} in ('completed','refunded','partially_refunded') then ${payments.amountUsd} else 0 end),0)::text`,
          feesUsd: sql<string>`coalesce(sum(case when ${payments.kind} = 'payment' and ${payments.status} in ('completed','refunded','partially_refunded') then ${payments.feeUsd} else 0 end),0)::text`,
          pendingUsd: sql<string>`coalesce(sum(case when ${payments.status} = 'pending' then ${payments.amountUsd} else 0 end),0)::text`,
        })
        .from(payments)
        .leftJoin(customers, eq(customers.id, payments.customerId))
        .leftJoin(products, eq(products.id, payments.productId))
        .where(where),
    ]);
    return {
      items: rows.map((r) => ({ ...r.payment, customerName: r.customerName, productName: r.productName, categoryName: r.categoryName, accountName: r.accountName, refundedAmount: r.refundedAmount })),
      total: agg!.total,
      totals: { revenueUsd: agg!.revenueUsd, feesUsd: agg!.feesUsd, pendingUsd: agg!.pendingUsd },
      page: q.page,
      pageSize: q.pageSize,
    };
  });

  app.get('/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const payment = await getOr404<Payment>(db, payments, id, org, 'Payment');
    const refunds = await db.select().from(payments)
      .where(and(eq(payments.refundOfPaymentId, id), isNull(payments.deletedAt))).orderBy(payments.occurredOn);
    return { ...payment, refunds };
  });

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) =>
      insertAudited(tx, payments, { ...(await buildPayment(tx, org, req.body)), organizationId: org, source: 'manual', createdBy: req.auth!.userId }, auditCtx(req), 'payment'),
    );
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Payment>(tx, payments, id, org, 'Payment');
      const ctx = auditCtx(req);
      if (before.kind === 'refund') {
        const input = refundInputSchema.parse(req.body);
        const original = await getOr404<Payment>(tx, payments, before.refundOfPaymentId!, org, 'Original payment');
        const remaining = new Decimal(original.amount).minus(await refundedTotal(tx, original.id, before.id));
        if (new Decimal(input.amount).gt(remaining)) {
          throw badRequest('Refund exceeds the amount still refundable', { amount: [`At most ${remaining.toFixed()} ${original.currency}`] });
        }
        const fxRate = await resolveFxRate(tx, org, before.currency, input.occurredOn, input.fxRate ?? before.fxRate);
        const row = await updateAudited(tx, payments, before, {
          occurredOn: input.occurredOn, amount: input.amount, fxRate,
          amountUsd: new Decimal(input.amount).times(fxRate).toFixed(4), notes: input.notes ?? null,
        }, ctx, 'payment');
        await syncRefundStatus(tx, original.id, ctx);
        return row;
      }
      const hasRefunds = (await refundedTotal(tx, id)).gt(0);
      const raw = { ...(req.body as object) } as Record<string, unknown>;
      // Status of a refunded payment is derived from its refunds.
      if (hasRefunds) raw.status = 'completed';
      const values = await buildPayment(tx, org, raw);
      if (hasRefunds) {
        if (new Decimal(values.amount).lt(await refundedTotal(tx, id))) throw badRequest('Amount is below the refunded total');
        if (values.currency !== before.currency) throw conflict('Currency of a refunded payment cannot change');
        values.status = before.status as typeof values.status;
      }
      return updateAudited(tx, payments, before, values, ctx, 'payment');
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<Payment>(tx, payments, id, org, 'Payment');
      if (before.kind === 'payment' && (await refundedTotal(tx, id)).gt(0)) {
        throw conflict('This payment has refunds. Delete the refunds first.');
      }
      await softDeleteAudited(tx, payments, before, auditCtx(req), 'payment');
      if (before.kind === 'refund') await syncRefundStatus(tx, before.refundOfPaymentId!, auditCtx(req));
    });
    return { ok: true };
  });

  app.post('/:id/refunds', write, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      const original = await getOr404<Payment>(tx, payments, id, org, 'Payment');
      return createRefund(tx, org, original, req.body, auditCtx(req), req.auth!.userId);
    });
    return reply.code(201).send(row);
  });
}
