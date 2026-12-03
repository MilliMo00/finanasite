import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { cryptoInputSchema, listQuerySchema } from '@metra/shared';
import { Decimal } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import { customers, cryptoTransactions, financialAccounts, payments, products } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { badRequest, conflict } from '../../lib/errors';
import type { AuditContext } from '../../lib/audit';
import { buildPayment, createRefund } from './income';

const idParam = z.object({ id: z.string().uuid() });
type CryptoTx = typeof cryptoTransactions.$inferSelect;
type Payment = typeof payments.$inferSelect;
type Account = typeof financialAccounts.$inferSelect;

/**
 * Valuation of a crypto payment:
 *   gross   = amount × rate           (value received, at transaction time)
 *   netFee  = networkFee × rate
 *   net     = gross − providerFee − netFee   (actually available to the company)
 */
export function valueCrypto(amount: string, rate: string, networkFeeCrypto: string, providerFeeUsd: string) {
  const gross = new Decimal(amount).times(rate);
  const networkFeeUsd = new Decimal(networkFeeCrypto).times(rate);
  const net = gross.minus(providerFeeUsd).minus(networkFeeUsd);
  return { grossValueUsd: gross.toFixed(4), networkFeeUsd: networkFeeUsd.toFixed(4), netAmountUsd: net.toFixed(4) };
}

export async function buildCrypto(tx: Tx, org: string, raw: unknown) {
  const input = cryptoInputSchema.parse(raw);
  await assertAsset(tx, org, input.assetCode, 'assetCode');
  await assertInOrg(tx, customers, input.customerId, org, 'customerId');
  await assertInOrg(tx, products, input.productId, org, 'productId');
  const account = await assertInOrg<Account>(tx, financialAccounts, input.accountId, org, 'accountId');
  if (account && account.currency !== input.assetCode) {
    throw badRequest('Asset must match the wallet account', { accountId: [`${account.name} holds ${account.currency}`] });
  }
  const v = valueCrypto(input.amountCrypto, input.exchangeRate, input.networkFeeCrypto, input.providerFeeUsd);
  if (new Decimal(v.netAmountUsd).lt(0)) throw badRequest('Fees exceed the payment value', { providerFeeUsd: ['Too large'] });
  const transactionAt = /^\d{4}-\d{2}-\d{2}$/.test(input.transactionAt) ? new Date(`${input.transactionAt}T12:00:00Z`) : new Date(input.transactionAt);
  return {
    recordAsIncome: input.recordAsIncome,
    values: {
      transactionAt,
      assetCode: input.assetCode,
      network: input.network ?? null,
      amountCrypto: input.amountCrypto,
      exchangeRate: input.exchangeRate,
      networkFeeCrypto: input.networkFeeCrypto,
      providerFeeUsd: input.providerFeeUsd,
      provider: input.provider ?? null,
      walletAddress: input.walletAddress ?? null,
      txHash: input.txHash ?? null,
      customerId: input.customerId ?? null,
      productId: input.productId ?? null,
      accountId: input.accountId ?? null,
      paymentStatus: input.paymentStatus,
      settlementStatus: input.settlementStatus,
      settledAt: input.settlementStatus === 'settled' ? new Date() : null,
      notes: input.notes ?? null,
      ...v,
    },
  };
}

/** Payment fields mirrored from a crypto transaction (the income side of the ledger). */
function paymentFromCrypto(c: Awaited<ReturnType<typeof buildCrypto>>['values']) {
  return {
    occurredOn: c.transactionAt.toISOString().slice(0, 10),
    customerId: c.customerId,
    productId: c.productId,
    description: `Crypto payment (${c.assetCode}${c.network ? ` · ${c.network}` : ''})`,
    amount: c.amountCrypto,
    currency: c.assetCode,
    fxRate: c.exchangeRate,
    feeUsd: new Decimal(c.providerFeeUsd).plus(c.networkFeeUsd).toFixed(4),
    paymentMethod: 'crypto',
    status: 'completed',
    accountId: c.accountId,
    transactionReference: c.txHash,
  };
}

/** Keep the linked income record consistent with the crypto transaction's status. */
export async function syncLinkedPayment(tx: Tx, org: string, row: CryptoTx, values: Awaited<ReturnType<typeof buildCrypto>>['values'], recordAsIncome: boolean, ctx: AuditContext, userId: string | null) {
  const confirmed = values.paymentStatus === 'confirmed';
  let linked = row.paymentId ? await getOr404<Payment>(tx, payments, row.paymentId, org, 'Linked payment').catch(() => null) : null;

  if (!linked && confirmed && recordAsIncome) {
    const p = await insertAudited<Payment>(tx, payments, {
      ...(await buildPayment(tx, org, paymentFromCrypto(values))), organizationId: org, source: row.source, createdBy: userId,
    }, ctx, 'payment');
    await updateAudited(tx, cryptoTransactions, row, { paymentId: p.id }, ctx, 'crypto_transaction');
    return;
  }
  if (!linked) return;

  if (values.paymentStatus === 'refunded') {
    if (linked.status === 'completed' || linked.status === 'partially_refunded') {
      const [{ refunded }] = (await tx.execute<{ refunded: string }>(sql`select coalesce(sum(amount),0)::text as refunded from payments where refund_of_payment_id = ${linked.id} and deleted_at is null and status = 'completed'`)) as unknown as [{ refunded: string }];
      const remaining = new Decimal(linked.amount).minus(refunded);
      if (remaining.gt(0)) {
        await createRefund(tx, org, linked, { occurredOn: new Date().toISOString().slice(0, 10), amount: remaining.toFixed(), fxRate: values.exchangeRate, notes: 'Crypto payment refunded' }, ctx, userId);
      }
    }
    return;
  }
  if (linked.status === 'refunded' || linked.status === 'partially_refunded') {
    throw conflict('The linked income has refunds; delete them before changing this payment');
  }
  const base = await buildPayment(tx, org, paymentFromCrypto(values));
  const status = confirmed ? 'completed' : values.paymentStatus === 'failed' ? 'failed' : values.paymentStatus === 'expired' ? 'cancelled' : 'pending';
  linked = await updateAudited<Payment>(tx, payments, linked, { ...base, status }, ctx, 'payment');
}

export default async function cryptoRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  app.get('/', async (req) => {
    const q = listQuerySchema.parse(req.query);
    const conds: SQL[] = [eq(cryptoTransactions.organizationId, req.auth!.organizationId), isNull(cryptoTransactions.deletedAt)];
    if (q.from) conds.push(sql`${cryptoTransactions.transactionAt} >= ${q.from}::date`);
    if (q.to) conds.push(sql`${cryptoTransactions.transactionAt} < (${q.to}::date + 1)`);
    if (q.status) conds.push(sql`${cryptoTransactions.paymentStatus} = ${q.status}`);
    if (q.q) conds.push(or(ilike(cryptoTransactions.txHash, `%${q.q}%`), ilike(cryptoTransactions.walletAddress, `%${q.q}%`), ilike(customers.name, `%${q.q}%`))!);
    const where = and(...conds);
    const [rows, [agg]] = await Promise.all([
      db.select({ c: cryptoTransactions, customerName: customers.name, productName: products.name, accountName: financialAccounts.name })
        .from(cryptoTransactions)
        .leftJoin(customers, eq(customers.id, cryptoTransactions.customerId))
        .leftJoin(products, eq(products.id, cryptoTransactions.productId))
        .leftJoin(financialAccounts, eq(financialAccounts.id, cryptoTransactions.accountId))
        .where(where)
        .orderBy(desc(cryptoTransactions.transactionAt))
        .limit(q.pageSize).offset((q.page - 1) * q.pageSize),
      db.select({
        total: sql<number>`count(*)::int`,
        grossUsd: sql<string>`coalesce(sum(${cryptoTransactions.grossValueUsd}) filter (where ${cryptoTransactions.paymentStatus} = 'confirmed'),0)::text`,
        feesUsd: sql<string>`coalesce(sum(${cryptoTransactions.providerFeeUsd} + ${cryptoTransactions.networkFeeUsd}) filter (where ${cryptoTransactions.paymentStatus} = 'confirmed'),0)::text`,
        netUsd: sql<string>`coalesce(sum(${cryptoTransactions.netAmountUsd}) filter (where ${cryptoTransactions.paymentStatus} = 'confirmed'),0)::text`,
      }).from(cryptoTransactions).leftJoin(customers, eq(customers.id, cryptoTransactions.customerId)).where(where),
    ]);
    return {
      items: rows.map((r) => ({ ...r.c, customerName: r.customerName, productName: r.productName, accountName: r.accountName })),
      total: agg!.total,
      totals: { grossUsd: agg!.grossUsd, feesUsd: agg!.feesUsd, netUsd: agg!.netUsd },
    };
  });

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const row = await db.transaction(async (tx) => {
      const { values, recordAsIncome } = await buildCrypto(tx, org, req.body);
      const created = await insertAudited<CryptoTx>(tx, cryptoTransactions, { ...values, organizationId: org, source: 'manual', createdBy: req.auth!.userId }, ctx, 'crypto_transaction');
      await syncLinkedPayment(tx, org, created, values, recordAsIncome, ctx, req.auth!.userId);
      return getOr404<CryptoTx>(tx, cryptoTransactions, created.id, org, 'Crypto transaction');
    });
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const before = await getOr404<CryptoTx>(tx, cryptoTransactions, id, org, 'Crypto transaction');
      const { values, recordAsIncome } = await buildCrypto(tx, org, req.body);
      const updated = await updateAudited<CryptoTx>(tx, cryptoTransactions, before, values, ctx, 'crypto_transaction');
      await syncLinkedPayment(tx, org, updated, values, recordAsIncome, ctx, req.auth!.userId);
      return getOr404<CryptoTx>(tx, cryptoTransactions, id, org, 'Crypto transaction');
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    await db.transaction(async (tx) => {
      const before = await getOr404<CryptoTx>(tx, cryptoTransactions, id, org, 'Crypto transaction');
      if (before.paymentId) {
        const linked = await getOr404<Payment>(tx, payments, before.paymentId, org, 'Linked payment').catch(() => null);
        if (linked) {
          if (linked.status !== 'completed' && linked.status !== 'pending' && linked.status !== 'failed' && linked.status !== 'cancelled') {
            throw conflict('The linked income has refunds; delete them first');
          }
          await softDeleteAudited(tx, payments, linked, ctx, 'payment');
        }
      }
      await softDeleteAudited(tx, cryptoTransactions, before, ctx, 'crypto_transaction');
    });
    return { ok: true };
  });
}
