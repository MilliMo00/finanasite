import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { expenseInputSchema, listQuerySchema, RECORD_SOURCES } from '@metra/shared';
import { Decimal } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import {
  attachments, campaigns, categories, contentProjects, departments, employees, expenses, financialAccounts, plannedExpenses,
  products, recurringExpenseOccurrences, recurringExpenses, vendors,
} from '../../db/schema';
import { recomputeNextPayment } from '../planning/recurring';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { resolveFxRate } from '../../lib/fx';
import { badRequest } from '../../lib/errors';
import type { AuditContext } from '../../lib/audit';
import { findOrCreateVendor } from '../reference/routes';

const idParam = z.object({ id: z.string().uuid() });
type Expense = typeof expenses.$inferSelect;
type Category = typeof categories.$inferSelect;
type Account = typeof financialAccounts.$inferSelect;

/** Validate references and compute USD values for an expense. Shared by forms and CSV import. */
export async function buildExpense(tx: Tx, org: string, raw: unknown, ctx: AuditContext) {
  const input = expenseInputSchema.parse(raw);
  await assertAsset(tx, org, input.currency);
  const cat = await assertInOrg<Category>(tx, categories, input.categoryId, org, 'categoryId');
  const sub = await assertInOrg<Category>(tx, categories, input.subcategoryId, org, 'subcategoryId');
  if (cat && (cat.kind !== 'expense' || cat.parentId)) throw badRequest('Choose a top-level expense category', { categoryId: ['Invalid category'] });
  if (sub) {
    if (!cat || sub.parentId !== cat.id) throw badRequest('Subcategory does not belong to the category', { subcategoryId: ['Wrong subcategory'] });
  }
  await assertInOrg(tx, departments, input.departmentId, org, 'departmentId');
  await assertInOrg(tx, employees, input.employeeId, org, 'employeeId');
  await assertInOrg(tx, campaigns, input.campaignId, org, 'campaignId');
  await assertInOrg(tx, contentProjects, input.contentProjectId, org, 'contentProjectId');
  await assertInOrg(tx, products, input.productId, org, 'productId');
  await assertInOrg(tx, attachments, input.receiptAttachmentId, org, 'receiptAttachmentId');
  let vendorId = input.vendorId ?? null;
  if (vendorId) await assertInOrg(tx, vendors, vendorId, org, 'vendorId');
  else if (input.vendorName) vendorId = (await findOrCreateVendor(tx, org, input.vendorName, ctx)).id;
  const account = await assertInOrg<Account>(tx, financialAccounts, input.accountId, org, 'accountId');
  if (account && account.currency !== input.currency) {
    throw badRequest('Currency must match the account', { accountId: [`${account.name} holds ${account.currency}`] });
  }
  const fxRate = await resolveFxRate(tx, org, input.currency, input.occurredOn, input.fxRate);
  return {
    kind: input.kind,
    occurredOn: input.occurredOn,
    description: input.description,
    amount: input.amount,
    currency: input.currency,
    fxRate,
    amountUsd: new Decimal(input.amount).times(fxRate).toFixed(4),
    categoryId: input.categoryId ?? null,
    subcategoryId: input.subcategoryId ?? null,
    departmentId: input.departmentId ?? null,
    vendorId,
    paymentMethod: input.paymentMethod ?? null,
    status: input.status,
    responsiblePerson: input.responsiblePerson ?? null,
    employeeId: input.employeeId ?? null,
    campaignId: input.campaignId ?? null,
    contentProjectId: input.contentProjectId ?? null,
    productId: input.productId ?? null,
    receiptAttachmentId: input.receiptAttachmentId ?? null,
    accountId: input.accountId ?? null,
    notes: input.notes ?? null,
  };
}

export default async function expenseRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };
  const subcat = alias(categories, 'subcat');

  app.get('/', async (req) => {
    const q = listQuerySchema.extend({ departmentId: z.string().uuid().optional(), vendorId: z.string().uuid().optional(), productId: z.string().uuid().optional() }).parse(req.query);
    const org = req.auth!.organizationId;
    const conds: SQL[] = [eq(expenses.organizationId, org), isNull(expenses.deletedAt)];
    if (q.from) conds.push(sql`${expenses.occurredOn} >= ${q.from}`);
    if (q.to) conds.push(sql`${expenses.occurredOn} <= ${q.to}`);
    if (q.status) conds.push(sql`${expenses.status} = ${q.status}`);
    if (q.categoryId) conds.push(or(eq(expenses.categoryId, q.categoryId), eq(expenses.subcategoryId, q.categoryId))!);
    if (q.departmentId) conds.push(eq(expenses.departmentId, q.departmentId));
    if (q.vendorId) conds.push(eq(expenses.vendorId, q.vendorId));
    if (q.productId) conds.push(eq(expenses.productId, q.productId));
    if (q.accountId) conds.push(eq(expenses.accountId, q.accountId));
    if (q.source && (RECORD_SOURCES as readonly string[]).includes(q.source)) conds.push(sql`${expenses.source} = ${q.source}`);
    if (q.q) {
      const like = `%${q.q}%`;
      conds.push(or(ilike(expenses.description, like), ilike(vendors.name, like), ilike(expenses.responsiblePerson, like), ilike(expenses.notes, like))!);
    }
    const where = and(...conds);
    const [rows, [agg]] = await Promise.all([
      db
        .select({
          expense: expenses,
          categoryName: categories.name,
          subcategoryName: subcat.name,
          departmentName: departments.name,
          vendorName: vendors.name,
          productName: products.name,
          accountName: financialAccounts.name,
          receiptFileName: attachments.fileName,
        })
        .from(expenses)
        .leftJoin(categories, eq(categories.id, expenses.categoryId))
        .leftJoin(subcat, eq(subcat.id, expenses.subcategoryId))
        .leftJoin(departments, eq(departments.id, expenses.departmentId))
        .leftJoin(vendors, eq(vendors.id, expenses.vendorId))
        .leftJoin(products, eq(products.id, expenses.productId))
        .leftJoin(financialAccounts, eq(financialAccounts.id, expenses.accountId))
        .leftJoin(attachments, eq(attachments.id, expenses.receiptAttachmentId))
        .where(where)
        .orderBy(desc(expenses.occurredOn), desc(expenses.createdAt))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db
        .select({
          total: sql<number>`count(*)::int`,
          paidUsd: sql<string>`coalesce(sum(case when ${expenses.status} = 'paid' then (case when ${expenses.kind} = 'refund' then -${expenses.amountUsd} else ${expenses.amountUsd} end) else 0 end),0)::text`,
          pendingUsd: sql<string>`coalesce(sum(case when ${expenses.status} = 'pending' then ${expenses.amountUsd} else 0 end),0)::text`,
        })
        .from(expenses)
        .leftJoin(vendors, eq(vendors.id, expenses.vendorId))
        .where(where),
    ]);
    return {
      items: rows.map((r) => ({
        ...r.expense, categoryName: r.categoryName, subcategoryName: r.subcategoryName, departmentName: r.departmentName,
        vendorName: r.vendorName, productName: r.productName, accountName: r.accountName, receiptFileName: r.receiptFileName,
      })),
      total: agg!.total,
      totals: { paidUsd: agg!.paidUsd, pendingUsd: agg!.pendingUsd },
      page: q.page,
      pageSize: q.pageSize,
    };
  });

  app.get('/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    return getOr404<Expense>(db, expenses, id, req.auth!.organizationId, 'Expense');
  });

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const row = await db.transaction(async (tx) =>
      insertAudited(tx, expenses, { ...(await buildExpense(tx, org, req.body, ctx)), organizationId: org, source: 'manual', createdBy: req.auth!.userId }, ctx, 'expense'),
    );
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const before = await getOr404<Expense>(tx, expenses, id, org, 'Expense');
      return updateAudited(tx, expenses, before, await buildExpense(tx, org, req.body, ctx), ctx, 'expense');
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<Expense>(tx, expenses, id, req.auth!.organizationId, 'Expense');
      const ctx = auditCtx(req);
      await softDeleteAudited(tx, expenses, before, ctx, 'expense');
      // A deleted payment no longer settles its expected / planned item: put it back to open.
      for (const occ of await tx.select().from(recurringExpenseOccurrences).where(eq(recurringExpenseOccurrences.expenseId, id))) {
        await updateAudited(tx, recurringExpenseOccurrences, occ, { status: 'expected', expenseId: null }, ctx, 'recurring_occurrence');
        const [rec] = await tx.select().from(recurringExpenses).where(eq(recurringExpenses.id, occ.recurringExpenseId));
        if (rec) await recomputeNextPayment(tx, rec, ctx);
      }
      for (const p of await tx.select().from(plannedExpenses).where(eq(plannedExpenses.expenseId, id))) {
        await updateAudited(tx, plannedExpenses, p, { status: 'approved', expenseId: null }, ctx, 'planned_expense');
      }
    });
    return { ok: true };
  });
}
