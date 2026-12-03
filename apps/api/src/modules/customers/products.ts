import type { FastifyInstance } from 'fastify';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isoDate, productInputSchema } from '@metra/shared';
import { todayISO } from '@metra/finance-engine';
import { isPayingOn } from '@metra/analytics-engine';
import type { Db } from '../../db/client';
import { products } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, getOr404 } from '../../lib/scope';
import { conflict, uniqueGuard } from '../../lib/errors';
import { latestRates } from '../../lib/fx';
import { expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { loadSubscriptions, toSpan } from './spans';

const idParam = z.object({ id: z.string().uuid() });
const r2 = (n: number) => Math.round(n * 100) / 100;
type Product = typeof products.$inferSelect;

export default async function productRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  /**
   * Products with performance for a period (all time when no dates):
   * revenue (Revenue KPI definition), payment fees, direct costs (paid expenses linked to the product),
   * contribution = revenue − fees − direct costs. Shared costs are not allocated to products.
   */
  app.get('/', async (req) => {
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
    const org = req.auth!.organizationId;
    const today = todayISO();
    const range = (col: 'p' | 'e') => {
      const c = sql.raw(`${col}.occurred_on`);
      return sql`${q.from ? sql`and ${c} >= ${q.from}` : sql``} ${q.to ? sql`and ${c} <= ${q.to}` : sql``}`;
    };
    const [rows, rev, cost, subs, rates] = await Promise.all([
      db.select().from(products).where(and(eq(products.organizationId, org), isNull(products.deletedAt))).orderBy(asc(products.status), asc(products.name)),
      db.execute<{ product_id: string | null; revenue: string; fees: string; refunds: string; buyers: string; n: string }>(sql`
        select p.product_id::text, sum(${signedRevenueUsd})::text as revenue, sum(${feeUsd})::text as fees,
               coalesce(sum(p.amount_usd) filter (where p.kind = 'refund'), 0)::text as refunds,
               count(distinct p.customer_id)::text as buyers, count(*) filter (where p.kind = 'payment')::text as n
          from payments p where p.organization_id = ${org} and ${revenueRowCond} ${range('p')}
         group by p.product_id`),
      db.execute<{ product_id: string; costs: string }>(sql`
        select e.product_id::text, sum(${signedExpenseUsd})::text as costs
          from expenses e where e.organization_id = ${org} and e.product_id is not null and ${expenseRowCond} ${range('e')}
         group by e.product_id`),
      loadSubscriptions(db, org),
      latestRates(db, org),
    ]);
    const revBy = new Map(rev.map((r) => [r.product_id, r]));
    const costBy = new Map(cost.map((r) => [r.product_id, Number(r.costs)]));
    const line = (id: string | null) => {
      const r = revBy.get(id);
      const revenue = r2(Number(r?.revenue ?? 0)), fees = r2(Number(r?.fees ?? 0)), directCosts = r2(id ? costBy.get(id) ?? 0 : 0);
      return {
        revenue, fees, refunds: r2(Number(r?.refunds ?? 0)), directCosts, contribution: r2(revenue - fees - directCosts),
        marginPct: revenue > 0 ? r2(((revenue - fees - directCosts) / revenue) * 100) : null,
        buyers: Number(r?.buyers ?? 0), payments: Number(r?.n ?? 0),
      };
    };
    const items = rows.map((p) => {
      const paying = subs.filter((s) => s.productId === p.id).map((s) => toSpan(s, rates)).filter((s) => isPayingOn(s, today));
      return {
        ...p, ...line(p.id),
        activeSubscriptions: paying.length,
        payingCustomers: new Set(paying.map((s) => s.customerId)).size,
        mrrUsd: paying.some((s) => s.mrrUsd === null) ? null : r2(paying.reduce((t, s) => t + (s.mrrUsd ?? 0), 0)),
      };
    });
    const unassigned = line(null);
    return {
      items,
      unassigned: unassigned.revenue !== 0 || unassigned.payments > 0 ? unassigned : null,
      totals: {
        revenue: r2(items.reduce((t, i) => t + i.revenue, 0) + unassigned.revenue),
        contribution: r2(items.reduce((t, i) => t + i.contribution, 0) + unassigned.contribution),
        mrrUsd: r2(items.reduce((t, i) => t + (i.mrrUsd ?? 0), 0)),
      },
    };
  });

  app.post('/', write, async (req, reply) => {
    const input = productInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      await assertAsset(tx, org, input.currency);
      return insertAudited(tx, products, { ...input, organizationId: org, createdBy: req.auth!.userId }, auditCtx(req), 'product');
    }).catch((e) => uniqueGuard(e, 'A product with this name already exists'));
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = productInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Product>(tx, products, id, org, 'Product');
      await assertAsset(tx, org, input.currency);
      return updateAudited(tx, products, before, input, auditCtx(req), 'product');
    }).catch((e) => uniqueGuard(e, 'A product with this name already exists'));
  });

  /** Products with history are archived rather than deleted, so past revenue keeps its product. */
  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<Product>(tx, products, id, org, 'Product');
      const [used] = await tx.execute<{ n: string }>(sql`
        select (select count(*) from payments where product_id = ${id} and deleted_at is null)
             + (select count(*) from subscriptions where product_id = ${id} and deleted_at is null)
             + (select count(*) from expenses where product_id = ${id} and deleted_at is null) as n`);
      if (Number(used!.n) > 0) throw conflict('This product has payments, subscriptions or costs. Archive it instead.');
      await softDeleteAudited(tx, products, before, auditCtx(req), 'product');
    });
    return { ok: true };
  });
}
