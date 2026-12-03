import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { customerInputSchema, CUSTOMER_STATUSES } from '@metra/shared';
import { todayISO } from '@metra/finance-engine';
import { isPayingOn } from '@metra/analytics-engine';
import type { Db } from '../../db/client';
import { campaigns, customers, payments, products, subscriptions } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertInOrg, getOr404 } from '../../lib/scope';
import { conflict } from '../../lib/errors';
import { latestRates } from '../../lib/fx';
import { revenueRowCond, signedRevenueUsd } from '../finance/ledger';
import { deriveStatus, loadSubscriptions, monthlyAmount, toSpan } from './spans';

const idParam = z.object({ id: z.string().uuid() });
const r2 = (n: number) => Math.round(n * 100) / 100;

type Customer = typeof customers.$inferSelect;

/** Revenue totals per customer (same definition as the Revenue KPI). */
async function revenueByCustomer(db: Db, org: string, customerId?: string) {
  const rows = await db.execute<{ customer_id: string; revenue: string; n: string; first_on: string; last_on: string }>(sql`
    select p.customer_id::text, sum(${signedRevenueUsd})::text as revenue, count(*) filter (where p.kind = 'payment')::text as n,
           min(p.occurred_on)::text as first_on, max(p.occurred_on)::text as last_on
      from payments p
     where p.organization_id = ${org} and p.customer_id is not null and ${revenueRowCond}
       ${customerId ? sql`and p.customer_id = ${customerId}` : sql``}
     group by p.customer_id`);
  return new Map(rows.map((r) => [r.customer_id, { revenue: r2(Number(r.revenue)), payments: Number(r.n), firstOn: r.first_on, lastOn: r.last_on }]));
}

export default async function customerRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  /** Customer list with status, current MRR and lifetime revenue. Computed in memory: an internal tool has thousands, not millions. */
  app.get('/', async (req) => {
    const q = z.object({
      q: z.string().trim().max(200).optional(),
      status: z.enum(CUSTOMER_STATUSES).optional(),
      productId: z.string().uuid().optional(),
      sort: z.enum(['name', 'revenue', 'mrr', 'recent']).default('revenue'),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(500).default(50),
    }).parse(req.query);
    const org = req.auth!.organizationId;
    const today = todayISO();
    const like = q.q ? `%${q.q}%` : null;
    const [rows, subs, rates, revenue, prods] = await Promise.all([
      db.select().from(customers).where(and(
        eq(customers.organizationId, org), isNull(customers.deletedAt),
        like ? sql`(${customers.name} ilike ${like} or ${customers.email} ilike ${like} or ${customers.company} ilike ${like})` : undefined,
      )),
      loadSubscriptions(db, org),
      latestRates(db, org),
      revenueByCustomer(db, org),
      db.select({ id: products.id, name: products.name }).from(products).where(eq(products.organizationId, org)),
    ]);
    const productName = new Map(prods.map((p) => [p.id, p.name]));
    const subsBy = new Map<string, typeof subs>();
    for (const s of subs) subsBy.set(s.customerId, [...(subsBy.get(s.customerId) ?? []), s]);

    let items = rows.map((c) => {
      const own = subsBy.get(c.id) ?? [];
      const derived = deriveStatus(own, today);
      const paying = own.map((s) => ({ s, span: toSpan(s, rates) })).filter((x) => isPayingOn(x.span, today));
      const rev = revenue.get(c.id);
      return {
        id: c.id, name: c.name, email: c.email, company: c.company, registeredOn: c.registeredOn, acquisitionSource: c.acquisitionSource,
        status: derived?.status ?? c.status, statusDerived: !!derived,
        products: [...new Set(paying.map((x) => productName.get(x.s.productId) ?? '—'))],
        productIds: [...new Set(own.map((s) => s.productId))],
        mrrUsd: paying.some((x) => x.span.mrrUsd === null) ? null : r2(paying.reduce((t, x) => t + (x.span.mrrUsd ?? 0), 0)),
        lifetimeRevenueUsd: rev?.revenue ?? 0, paymentsCount: rev?.payments ?? 0, firstPaymentOn: rev?.firstOn ?? null, lastPaymentOn: rev?.lastOn ?? null,
        createdAt: c.createdAt,
      };
    });
    const counts = Object.fromEntries(CUSTOMER_STATUSES.map((s) => [s, items.filter((i) => i.status === s).length]));
    if (q.status) items = items.filter((i) => i.status === q.status);
    if (q.productId) items = items.filter((i) => i.productIds.includes(q.productId!));
    const sorters: Record<typeof q.sort, (a: typeof items[0], b: typeof items[0]) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      revenue: (a, b) => b.lifetimeRevenueUsd - a.lifetimeRevenueUsd || a.name.localeCompare(b.name),
      mrr: (a, b) => (b.mrrUsd ?? 0) - (a.mrrUsd ?? 0) || a.name.localeCompare(b.name),
      recent: (a, b) => (b.lastPaymentOn ?? '').localeCompare(a.lastPaymentOn ?? '') || +b.createdAt - +a.createdAt,
    };
    items.sort(sorters[q.sort]);
    const withRevenue = items.filter((i) => i.paymentsCount > 0);
    return {
      items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map(({ productIds: _p, createdAt: _c, ...i }) => i),
      total: items.length,
      counts,
      totals: {
        lifetimeRevenueUsd: r2(items.reduce((t, i) => t + i.lifetimeRevenueUsd, 0)),
        mrrUsd: r2(items.reduce((t, i) => t + (i.mrrUsd ?? 0), 0)),
        avgRevenuePerPayingCustomer: withRevenue.length ? r2(withRevenue.reduce((t, i) => t + i.lifetimeRevenueUsd, 0) / withRevenue.length) : null,
      },
    };
  });

  /** One customer: profile, subscriptions, payment history and totals. */
  app.get('/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const today = todayISO();
    const c = await getOr404<Customer>(db, customers, id, org, 'Customer');
    const [subRows, payRows, rates, revenue, campaign] = await Promise.all([
      db.select({ s: subscriptions, productName: products.name }).from(subscriptions)
        .leftJoin(products, eq(products.id, subscriptions.productId))
        .where(and(eq(subscriptions.customerId, id), isNull(subscriptions.deletedAt)))
        .orderBy(desc(subscriptions.startedOn)),
      db.select({ p: payments, productName: products.name }).from(payments)
        .leftJoin(products, eq(products.id, payments.productId))
        .where(and(eq(payments.customerId, id), eq(payments.organizationId, org), isNull(payments.deletedAt)))
        .orderBy(desc(payments.occurredOn), desc(payments.createdAt)).limit(200),
      latestRates(db, org),
      revenueByCustomer(db, org, id),
      c.campaignId ? db.select({ name: campaigns.name }).from(campaigns).where(eq(campaigns.id, c.campaignId)) : Promise.resolve([]),
    ]);
    const derived = deriveStatus(subRows.map((r) => r.s), today);
    const subs = subRows.map(({ s, productName }) => {
      const span = toSpan(s, rates);
      return { ...s, productName, monthlyAmount: monthlyAmount(s).toFixed(2), mrrUsd: span.mrrUsd, paidFrom: span.paidFrom, endsOn: span.endsOn, paying: isPayingOn(span, today) };
    });
    const rev = revenue.get(id);
    const paying = subs.filter((s) => s.paying);
    return {
      customer: { ...c, status: derived?.status ?? c.status, statusDerived: !!derived, campaignName: campaign[0]?.name ?? null },
      subscriptions: subs,
      payments: payRows.map(({ p, productName }) => ({ ...p, productName })),
      stats: {
        lifetimeRevenueUsd: rev?.revenue ?? 0,
        paymentsCount: rev?.payments ?? 0,
        firstPaymentOn: rev?.firstOn ?? null,
        lastPaymentOn: rev?.lastOn ?? null,
        mrrUsd: paying.some((s) => s.mrrUsd === null) ? null : r2(paying.reduce((t, s) => t + (s.mrrUsd ?? 0), 0)),
        customerSince: derived?.convertedOn ?? rev?.firstOn ?? c.registeredOn,
      },
    };
  });

  app.post('/', write, async (req, reply) => {
    const input = customerInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const today = todayISO();
    const row = await db.transaction(async (tx) => {
      await assertInOrg(tx, campaigns, input.campaignId, org, 'campaignId');
      return insertAudited(tx, customers, {
        ...input, email: input.email?.toLowerCase() ?? null, organizationId: org, registeredOn: input.registeredOn ?? today,
        convertedOn: input.status === 'active' ? input.registeredOn ?? today : null, createdBy: req.auth!.userId,
      }, auditCtx(req), 'customer');
    });
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = customerInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Customer>(tx, customers, id, org, 'Customer');
      await assertInOrg(tx, campaigns, input.campaignId, org, 'campaignId');
      const subs = await tx.select().from(subscriptions).where(and(eq(subscriptions.customerId, id), isNull(subscriptions.deletedAt)));
      const derived = deriveStatus(subs);
      // With subscriptions, status follows them; the manual value is ignored.
      const status = derived ? { status: derived.status, convertedOn: derived.convertedOn, churnedOn: derived.churnedOn } : { status: input.status };
      return updateAudited(tx, customers, before, {
        ...input, email: input.email?.toLowerCase() ?? null, registeredOn: input.registeredOn ?? before.registeredOn, ...status,
      }, auditCtx(req), 'customer');
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<Customer>(tx, customers, id, org, 'Customer');
      const subs = await tx.select().from(subscriptions).where(and(eq(subscriptions.customerId, id), isNull(subscriptions.deletedAt)));
      const status = deriveStatus(subs)?.status;
      if (status === 'active' || status === 'past_due' || status === 'trial') {
        throw conflict('This customer has a running subscription. End it first.');
      }
      await softDeleteAudited(tx, customers, before, auditCtx(req), 'customer');
    });
    return { ok: true };
  });
}
