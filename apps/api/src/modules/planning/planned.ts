import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gte, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { confirmPaymentSchema, isoDate, plannedInputSchema, PLANNED_EXPENSE_STATUSES, type BillingInterval } from '@metra/shared';
import { addDays, Decimal, occurrencesBetween, parseISODate, periodDays, todayISO } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import {
  campaigns, categories, contentProjects, departments, expenses, plannedExpenses, recurringExpenseOccurrences, recurringExpenses, vendors,
} from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { latestRates } from '../../lib/fx';
import { badRequest, conflict } from '../../lib/errors';
import type { AuditContext } from '../../lib/audit';
import { buildExpense } from '../finance/expenses';
import { findOrCreateVendor } from '../reference/routes';
import { ensureOccurrences, OCCURRENCE_HORIZON_DAYS, paidAmount } from './recurring';

type Planned = typeof plannedExpenses.$inferSelect;
const idParam = z.object({ id: z.string().uuid() });

async function buildPlanned(tx: Tx, org: string, raw: unknown, ctx: AuditContext) {
  const input = plannedInputSchema.parse(raw);
  await assertAsset(tx, org, input.currency);
  const cat = await assertInOrg<typeof categories.$inferSelect>(tx, categories, input.categoryId, org, 'categoryId');
  const sub = await assertInOrg<typeof categories.$inferSelect>(tx, categories, input.subcategoryId, org, 'subcategoryId');
  if (cat && (cat.kind !== 'expense' || cat.parentId)) throw badRequest('Choose a top-level expense category', { categoryId: ['Invalid category'] });
  if (sub && (!cat || sub.parentId !== cat.id)) throw badRequest('Subcategory does not belong to the category', { subcategoryId: ['Wrong subcategory'] });
  await assertInOrg(tx, departments, input.departmentId, org, 'departmentId');
  await assertInOrg(tx, campaigns, input.campaignId, org, 'campaignId');
  await assertInOrg(tx, contentProjects, input.contentProjectId, org, 'contentProjectId');
  let vendorId = input.vendorId ?? null;
  if (vendorId) await assertInOrg(tx, vendors, vendorId, org, 'vendorId');
  else if (input.vendorName) vendorId = (await findOrCreateVendor(tx, org, input.vendorName, ctx)).id;
  return {
    description: input.description, amount: input.amount, currency: input.currency,
    categoryId: input.categoryId ?? null, subcategoryId: input.subcategoryId ?? null, departmentId: input.departmentId ?? null, vendorId,
    campaignId: input.campaignId ?? null, contentProjectId: input.contentProjectId ?? null,
    dueOn: input.dueOn, status: input.status, notes: input.notes ?? null,
  };
}

export default async function plannedRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  app.get('/', async (req) => {
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional(), status: z.string().max(20).optional() }).parse(req.query);
    const org = req.auth!.organizationId;
    const today = todayISO();
    const conds: SQL[] = [eq(plannedExpenses.organizationId, org), isNull(plannedExpenses.deletedAt)];
    if (q.from) conds.push(gte(plannedExpenses.dueOn, q.from));
    if (q.to) conds.push(lte(plannedExpenses.dueOn, q.to));
    if (q.status === 'open') conds.push(sql`${plannedExpenses.status} in ('planned','approved','due')`);
    else if (q.status === 'overdue') conds.push(sql`${plannedExpenses.status} in ('planned','approved','due') and ${plannedExpenses.dueOn} < ${today}`);
    else if (q.status && (PLANNED_EXPENSE_STATUSES as readonly string[]).includes(q.status)) conds.push(sql`${plannedExpenses.status} = ${q.status}`);
    const rows = await db
      .select({ p: plannedExpenses, categoryName: categories.name, departmentName: departments.name, vendorName: vendors.name })
      .from(plannedExpenses)
      .leftJoin(categories, eq(categories.id, plannedExpenses.categoryId))
      .leftJoin(departments, eq(departments.id, plannedExpenses.departmentId))
      .leftJoin(vendors, eq(vendors.id, plannedExpenses.vendorId))
      .where(and(...conds))
      .orderBy(asc(plannedExpenses.dueOn))
      .limit(1000);
    const rates = await latestRates(db, org);
    const items = rows.map(({ p, ...names }) => {
      const rate = rates.get(p.currency);
      const open = ['planned', 'approved', 'due'].includes(p.status);
      return { ...p, ...names, amountUsd: rate ? Number(new Decimal(p.amount).times(rate).toFixed(2)) : null, overdue: open && p.dueOn < today };
    });
    const openItems = items.filter((i) => ['planned', 'approved', 'due'].includes(i.status));
    const sumUsd = (xs: typeof items) => Math.round(xs.reduce((s, i) => s + (i.amountUsd ?? 0), 0) * 100) / 100;
    return {
      items,
      summary: {
        openUsd: sumUsd(openItems),
        next30Usd: sumUsd(openItems.filter((i) => i.dueOn >= today && i.dueOn <= addDays(today, 30))),
        next90Usd: sumUsd(openItems.filter((i) => i.dueOn >= today && i.dueOn <= addDays(today, 90))),
        approvedUsd: sumUsd(openItems.filter((i) => i.status === 'approved')),
        overdueCount: openItems.filter((i) => i.overdue).length,
        missingRates: [...new Set(openItems.filter((i) => i.amountUsd === null).map((i) => i.currency))],
      },
    };
  });

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const row = await db.transaction(async (tx) =>
      insertAudited(tx, plannedExpenses, { ...(await buildPlanned(tx, org, req.body, ctx)), organizationId: org, createdBy: req.auth!.userId }, ctx, 'planned_expense'),
    );
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const before = await getOr404<Planned>(tx, plannedExpenses, id, org, 'Planned expense');
      if (before.status === 'paid') throw conflict('This expense is already paid. Edit the actual expense instead.');
      return updateAudited(tx, plannedExpenses, before, await buildPlanned(tx, org, req.body, ctx), ctx, 'planned_expense');
    });
  });

  /** Quick status change (approve, mark due, cancel, re-plan). */
  app.post('/:id/status', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const { status } = z.object({ status: z.enum(['planned', 'approved', 'due', 'cancelled']) }).parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Planned>(tx, plannedExpenses, id, org, 'Planned expense');
      if (before.status === 'paid') throw conflict('This expense is already paid');
      return updateAudited(tx, plannedExpenses, before, { status }, auditCtx(req), 'planned_expense');
    });
  });

  /** Confirm payment: creates the actual expense and links it. Only now does it affect profit. */
  app.post('/:id/pay', write, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const input = confirmPaymentSchema.parse(req.body ?? {});
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const today = todayISO();
    const expense = await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from planned_expenses where id = ${id} for update`);
      const p = await getOr404<Planned>(tx, plannedExpenses, id, org, 'Planned expense');
      if (p.status === 'paid' || p.status === 'cancelled') throw conflict(`This expense is ${p.status}`);
      const values = await buildExpense(tx, org, {
        occurredOn: input.occurredOn ?? (p.dueOn <= today ? p.dueOn : today), description: p.description,
        amount: paidAmount(input, p), currency: input.currency ?? p.currency, fxRate: input.fxRate ?? null,
        categoryId: p.categoryId, subcategoryId: p.subcategoryId, departmentId: p.departmentId, vendorId: p.vendorId,
        campaignId: p.campaignId, contentProjectId: p.contentProjectId, paymentMethod: input.paymentMethod ?? null,
        accountId: input.accountId ?? null, receiptAttachmentId: input.receiptAttachmentId ?? null, notes: input.notes ?? p.notes, status: 'paid',
      }, ctx);
      const e = await insertAudited<{ id: string }>(tx, expenses, { ...values, organizationId: org, source: 'manual', createdBy: req.auth!.userId }, ctx, 'expense');
      await updateAudited(tx, plannedExpenses, p, { status: 'paid', expenseId: e.id }, ctx, 'planned_expense');
      return e;
    });
    return reply.code(201).send(expense);
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<Planned>(tx, plannedExpenses, id, req.auth!.organizationId, 'Planned expense');
      await softDeleteAudited(tx, plannedExpenses, before, auditCtx(req), 'planned_expense');
    });
    return { ok: true };
  });
}

/** Future-expense calendar: planned expenses + recurring payments (stored or projected from schedules). */
export async function calendarRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => {
    const q = z.object({ from: isoDate, to: isoDate }).parse(req.query);
    if (q.from > q.to || periodDays({ from: q.from, to: q.to }) > 92) throw badRequest('Choose a range of up to 3 months');
    const org = req.auth!.organizationId;
    const today = todayISO();
    await ensureOccurrences(db, org, today);
    const rates = await latestRates(db, org);
    const usd = (amount: string, currency: string) => {
      const r = rates.get(currency);
      return r ? Number(new Decimal(amount).times(r).toFixed(2)) : null;
    };

    const planned = await db.select().from(plannedExpenses).where(and(
      eq(plannedExpenses.organizationId, org), isNull(plannedExpenses.deletedAt), ne(plannedExpenses.status, 'cancelled'),
      gte(plannedExpenses.dueOn, q.from), lte(plannedExpenses.dueOn, q.to),
    ));
    const stored = await db
      .select({ o: recurringExpenseOccurrences, name: recurringExpenses.name })
      .from(recurringExpenseOccurrences)
      .innerJoin(recurringExpenses, and(eq(recurringExpenses.id, recurringExpenseOccurrences.recurringExpenseId), isNull(recurringExpenses.deletedAt)))
      .where(and(eq(recurringExpenseOccurrences.organizationId, org), gte(recurringExpenseOccurrences.dueOn, q.from), lte(recurringExpenseOccurrences.dueOn, q.to)));

    // Beyond the stored horizon, project from active schedules.
    const horizon = addDays(today, OCCURRENCE_HORIZON_DAYS);
    const projected: Array<{ id: string; name: string; dueOn: string; amount: string; currency: string }> = [];
    if (q.to > horizon) {
      const recs = await db.select().from(recurringExpenses).where(and(eq(recurringExpenses.organizationId, org), isNull(recurringExpenses.deletedAt), eq(recurringExpenses.status, 'active')));
      const from = q.from > horizon ? q.from : addDays(horizon, 1);
      for (const r of recs) {
        if (!r.nextPaymentOn) continue;
        for (const d of occurrencesBetween(r.nextPaymentOn, { interval: r.billingInterval as BillingInterval, customDays: r.customIntervalDays }, from, q.to, r.endOn, 200, parseISODate(r.startOn).getUTCDate())) {
          projected.push({ id: r.id, name: r.name, dueOn: d, amount: r.amount, currency: r.currency });
        }
      }
    }

    return [
      ...planned.map((p) => ({ kind: 'planned' as const, id: p.id, name: p.description, dueOn: p.dueOn, amount: p.amount, currency: p.currency, amountUsd: usd(p.amount, p.currency), status: p.status, overdue: ['planned', 'approved', 'due'].includes(p.status) && p.dueOn < today })),
      ...stored.map(({ o, name }) => ({ kind: 'recurring' as const, id: o.id, name, dueOn: o.dueOn, amount: o.amount, currency: o.currency, amountUsd: usd(o.amount, o.currency), status: o.status, overdue: o.status === 'expected' && o.dueOn < today })),
      ...projected.map((p) => ({ kind: 'recurring' as const, id: p.id, name: p.name, dueOn: p.dueOn, amount: p.amount, currency: p.currency, amountUsd: usd(p.amount, p.currency), status: 'projected', overdue: false })),
    ].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  });
}

/** Open planned expenses by due month, USD (for forecasts). */
export async function plannedByMonth(db: Db, org: string, from: string, to: string) {
  const rates = await latestRates(db, org);
  const rows = await db.select().from(plannedExpenses).where(and(
    eq(plannedExpenses.organizationId, org), isNull(plannedExpenses.deletedAt),
    sql`${plannedExpenses.status} in ('planned','approved','due')`, gte(plannedExpenses.dueOn, from), lte(plannedExpenses.dueOn, to),
  ));
  const out: Record<string, number> = {};
  for (const p of rows) {
    const r = rates.get(p.currency);
    if (!r) continue;
    const k = p.dueOn.slice(0, 7) + '-01';
    out[k] = (out[k] ?? 0) + Number(new Decimal(p.amount).times(r).toFixed(2));
  }
  return out;
}
