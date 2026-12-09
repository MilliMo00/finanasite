import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  assetInputSchema, categoryInputSchema, exchangeRateInputSchema, namedInputSchema,
  vendorInputSchema, REPORTING_CURRENCY,
} from '@metra/shared';
import type { Db, DbOrTx } from '../../db/client';
import {
  assets, categories, customers, departments, exchangeRates, expenses, financialAccounts, payments, plannedExpenses,
  products, recurringExpenses, vendors, employees, campaigns, contentProjects,
} from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { writeAudit } from '../../lib/audit';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { badRequest, conflict, uniqueGuard } from '../../lib/errors';

const idParam = z.object({ id: z.string().uuid() });

/** Find a vendor by name (case-insensitive) or create it. */
export async function findOrCreateVendor(tx: DbOrTx, orgId: string, name: string, ctx: ReturnType<typeof auditCtx>) {
  const [existing] = await tx
    .select()
    .from(vendors)
    .where(and(eq(vendors.organizationId, orgId), eq(sql`lower(${vendors.name})`, name.trim().toLowerCase()), isNull(vendors.deletedAt)))
    .limit(1);
  if (existing) return existing;
  return insertAudited<typeof vendors.$inferSelect>(tx, vendors, { organizationId: orgId, name: name.trim() }, ctx, 'vendor');
}

export default async function referenceRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };
  const admin = { preHandler: app.requireRole('owner', 'admin') };

  /** Everything forms need for their selects, in one request. */
  app.get('/reference', async (req) => {
    const org = req.auth!.organizationId;
    const [cats, depts, vends, assetRows, accounts, prods, custs, emps, camps, projects] = await Promise.all([
      db.select().from(categories).where(eq(categories.organizationId, org)).orderBy(asc(categories.sortOrder), asc(categories.name)),
      db.select().from(departments).where(eq(departments.organizationId, org)).orderBy(asc(departments.name)),
      db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(and(eq(vendors.organizationId, org), isNull(vendors.deletedAt))).orderBy(asc(vendors.name)),
      db.select().from(assets).where(eq(assets.organizationId, org)).orderBy(asc(assets.kind), asc(assets.code)),
      db.select({ id: financialAccounts.id, name: financialAccounts.name, currency: financialAccounts.currency, type: financialAccounts.type, isActive: financialAccounts.isActive, institution: financialAccounts.institution })
        .from(financialAccounts).where(and(eq(financialAccounts.organizationId, org), isNull(financialAccounts.deletedAt))).orderBy(asc(financialAccounts.name)),
      db.select({ id: products.id, name: products.name, status: products.status }).from(products).where(and(eq(products.organizationId, org), isNull(products.deletedAt))).orderBy(asc(products.name)),
      db.select({ id: customers.id, name: customers.name, email: customers.email }).from(customers).where(and(eq(customers.organizationId, org), isNull(customers.deletedAt))).orderBy(asc(customers.name)).limit(2000),
      db.select({ id: employees.id, name: employees.fullName }).from(employees).where(and(eq(employees.organizationId, org), isNull(employees.deletedAt))).orderBy(asc(employees.fullName)),
      db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(and(eq(campaigns.organizationId, org), isNull(campaigns.deletedAt))).orderBy(asc(campaigns.name)),
      db.select({ id: contentProjects.id, name: contentProjects.name }).from(contentProjects).where(and(eq(contentProjects.organizationId, org), isNull(contentProjects.deletedAt))).orderBy(asc(contentProjects.name)),
    ]);
    return {
      categories: cats, departments: depts, vendors: vends, assets: assetRows, accounts, products: prods,
      customers: custs, employees: emps, campaigns: camps, contentProjects: projects,
    };
  });

  // ---- Categories --------------------------------------------------------
  app.post('/categories', write, async (req, reply) => {
    const input = categoryInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      if (input.parentId) {
        const parent = await assertInOrg<typeof categories.$inferSelect>(tx, categories, input.parentId, org, 'parentId');
        if (parent!.parentId) throw badRequest('Categories support two levels only', { parentId: ['Choose a top-level category'] });
        if (parent!.kind !== input.kind) throw badRequest('Parent category is of a different kind', { parentId: ['Wrong kind'] });
      }
      return insertAudited(tx, categories, { ...input, organizationId: org }, auditCtx(req), 'category').catch((e) =>
        uniqueGuard(e, 'A category with this name already exists here'),
      );
    });
    return reply.code(201).send(row);
  });

  app.put('/categories/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = categoryInputSchema.omit({ kind: true, parentId: true }).parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof categories.$inferSelect>(tx, categories, id, org, 'Category');
      return updateAudited(tx, categories, before, input, auditCtx(req), 'category').catch((e) =>
        uniqueGuard(e, 'A category with this name already exists here'),
      );
    });
  });

  /** Delete only unused categories; otherwise ask to archive (keeps history intact). */
  app.delete('/categories/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<typeof categories.$inferSelect>(tx, categories, id, org, 'Category');
      const used = await Promise.all([
        tx.select({ n: count() }).from(categories).where(eq(categories.parentId, id)),
        tx.select({ n: count() }).from(expenses).where(or(eq(expenses.categoryId, id), eq(expenses.subcategoryId, id))),
        tx.select({ n: count() }).from(payments).where(eq(payments.categoryId, id)),
        tx.select({ n: count() }).from(recurringExpenses).where(or(eq(recurringExpenses.categoryId, id), eq(recurringExpenses.subcategoryId, id))),
        tx.select({ n: count() }).from(plannedExpenses).where(or(eq(plannedExpenses.categoryId, id), eq(plannedExpenses.subcategoryId, id))),
      ]);
      if (used.some(([r]) => r!.n > 0)) throw conflict('This category is in use or has subcategories. Archive it instead.');
      await tx.delete(categories).where(eq(categories.id, id));
      await writeAudit(tx, auditCtx(req), { action: 'delete', entityType: 'category', entityId: id, before });
    });
    return { ok: true };
  });

  // ---- Departments -------------------------------------------------------
  app.post('/departments', write, async (req, reply) => {
    const input = namedInputSchema.parse(req.body);
    const row = await db.transaction((tx) =>
      insertAudited(tx, departments, { ...input, organizationId: req.auth!.organizationId }, auditCtx(req), 'department'),
    ).catch((e) => uniqueGuard(e, 'A department with this name already exists'));
    return reply.code(201).send(row);
  });

  app.put('/departments/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = namedInputSchema.parse(req.body);
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof departments.$inferSelect>(tx, departments, id, req.auth!.organizationId, 'Department');
      return updateAudited(tx, departments, before, input, auditCtx(req), 'department');
    }).catch((e) => uniqueGuard(e, 'A department with this name already exists'));
  });

  // ---- Vendors -----------------------------------------------------------
  app.post('/vendors', write, async (req, reply) => {
    const input = vendorInputSchema.parse(req.body);
    const row = await db.transaction((tx) =>
      insertAudited(tx, vendors, { ...input, organizationId: req.auth!.organizationId }, auditCtx(req), 'vendor'),
    ).catch((e) => uniqueGuard(e, 'A vendor with this name already exists'));
    return reply.code(201).send(row);
  });

  app.put('/vendors/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = vendorInputSchema.parse(req.body);
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof vendors.$inferSelect>(tx, vendors, id, req.auth!.organizationId, 'Vendor');
      return updateAudited(tx, vendors, before, input, auditCtx(req), 'vendor');
    }).catch((e) => uniqueGuard(e, 'A vendor with this name already exists'));
  });

  app.delete('/vendors/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<typeof vendors.$inferSelect>(tx, vendors, id, req.auth!.organizationId, 'Vendor');
      await softDeleteAudited(tx, vendors, before, auditCtx(req), 'vendor');
    });
    return { ok: true };
  });

  // ---- Assets (currencies & crypto) --------------------------------------
  app.post('/assets', admin, async (req, reply) => {
    const input = assetInputSchema.parse(req.body);
    const row = await db.transaction((tx) =>
      insertAudited(tx, assets, { ...input, organizationId: req.auth!.organizationId }, auditCtx(req), 'asset'),
    ).catch((e) => uniqueGuard(e, `${input.code} already exists`));
    return reply.code(201).send(row);
  });

  app.put('/assets/:id', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = assetInputSchema.omit({ code: true }).parse(req.body);
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof assets.$inferSelect>(tx, assets, id, req.auth!.organizationId, 'Currency');
      if (before.code === REPORTING_CURRENCY && !input.isActive) throw badRequest('The reporting currency cannot be deactivated');
      return updateAudited(tx, assets, before, input, auditCtx(req), 'asset');
    });
  });

  // ---- Exchange rates ----------------------------------------------------
  app.get('/exchange-rates', async (req) => {
    const q = z.object({ baseCode: z.string().max(10).optional() }).parse(req.query);
    const conds = [eq(exchangeRates.organizationId, req.auth!.organizationId), sql`${exchangeRates.baseCode} <> ${REPORTING_CURRENCY}`];
    if (q.baseCode) conds.push(eq(exchangeRates.baseCode, q.baseCode.toUpperCase()));
    return db.select().from(exchangeRates).where(and(...conds)).orderBy(desc(exchangeRates.rateDate), asc(exchangeRates.baseCode)).limit(500);
  });

  /** Add or replace the rate for a currency on a date. */
  app.post('/exchange-rates', write, async (req, reply) => {
    const input = exchangeRateInputSchema.parse(req.body);
    if (input.baseCode === REPORTING_CURRENCY) throw badRequest('USD is the reporting currency; its rate is always 1');
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      await assertAsset(tx, org, input.baseCode, 'baseCode');
      const [existing] = await tx.select().from(exchangeRates).where(and(
        eq(exchangeRates.organizationId, org), eq(exchangeRates.baseCode, input.baseCode),
        eq(exchangeRates.quoteCode, REPORTING_CURRENCY), eq(exchangeRates.rateDate, input.rateDate),
      ));
      if (existing) return updateAudited(tx, exchangeRates, existing, { rate: input.rate }, auditCtx(req), 'exchange_rate');
      return insertAudited(tx, exchangeRates, { ...input, quoteCode: REPORTING_CURRENCY, organizationId: org }, auditCtx(req), 'exchange_rate');
    });
    return reply.code(201).send(row);
  });

  app.delete('/exchange-rates/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<typeof exchangeRates.$inferSelect>(tx, exchangeRates, id, req.auth!.organizationId, 'Exchange rate');
      if (before.baseCode === REPORTING_CURRENCY) throw badRequest('Cannot delete the reporting currency rate');
      await tx.delete(exchangeRates).where(eq(exchangeRates.id, id));
      await writeAudit(tx, auditCtx(req), { action: 'delete', entityType: 'exchange_rate', entityId: id, before });
    });
    return { ok: true };
  });

}
