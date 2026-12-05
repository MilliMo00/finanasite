import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { confirmPaymentSchema, isoDate, recurringInputSchema, type BillingInterval } from '@metra/shared';
import {
  addDays, Decimal, firstOnOrAfter, monthlyEquivalent, nextDate, occurrencesBetween, parseISODate, todayISO, type IntervalSpec,
} from '@metra/finance-engine';
import type { Db, DbOrTx, Tx } from '../../db/client';
import { categories, departments, expenses, recurringExpenseOccurrences, recurringExpenses, vendors } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { latestRates } from '../../lib/fx';
import { badRequest, conflict } from '../../lib/errors';
import type { AuditContext } from '../../lib/audit';
import { buildExpense } from '../finance/expenses';
import { findOrCreateVendor } from '../reference/routes';

/** Expected payments are materialised this many days ahead. */
export const OCCURRENCE_HORIZON_DAYS = 90;

type Recurring = typeof recurringExpenses.$inferSelect;
type Occurrence = typeof recurringExpenseOccurrences.$inferSelect;
const idParam = z.object({ id: z.string().uuid() });

export const specOf = (r: Pick<Recurring, 'billingInterval' | 'customIntervalDays'>): IntervalSpec => ({
  interval: r.billingInterval as BillingInterval, customDays: r.customIntervalDays,
});
const anchorOf = (r: Pick<Recurring, 'startOn'>) => parseISODate(r.startOn).getUTCDate();

/**
 * Create the expected-payment rows for active schedules up to the horizon. Idempotent
 * (unique recurring_id + due_on); paid or skipped rows are never touched.
 */
export async function ensureOccurrences(db: DbOrTx, org: string, today = todayISO()) {
  const horizon = addDays(today, OCCURRENCE_HORIZON_DAYS);
  const rows = await db.select().from(recurringExpenses).where(and(
    eq(recurringExpenses.organizationId, org), isNull(recurringExpenses.deletedAt), eq(recurringExpenses.status, 'active'),
  ));
  const values = rows.flatMap((r) =>
    r.nextPaymentOn
      ? occurrencesBetween(r.nextPaymentOn, specOf(r), r.nextPaymentOn, horizon, r.endOn, 500, anchorOf(r)).map((dueOn) => ({
          organizationId: org, recurringExpenseId: r.id, dueOn, amount: r.amount, currency: r.currency,
        }))
      : [],
  );
  if (values.length) await db.insert(recurringExpenseOccurrences).values(values).onConflictDoNothing();
}

/** Drop not-yet-due expected rows (after an edit, pause or cancel) so they are regenerated from the new schedule. */
async function clearFutureExpected(tx: Tx, recurringId: string, today: string) {
  await tx.delete(recurringExpenseOccurrences).where(and(
    eq(recurringExpenseOccurrences.recurringExpenseId, recurringId),
    eq(recurringExpenseOccurrences.status, 'expected'),
    gte(recurringExpenseOccurrences.dueOn, today),
  ));
}

/** Earliest still-expected date, else the schedule date after the last handled one. */
export async function recomputeNextPayment(tx: Tx, r: Recurring, ctx: AuditContext) {
  const [pending] = await tx.select({ d: sql<string>`min(${recurringExpenseOccurrences.dueOn})::text` }).from(recurringExpenseOccurrences)
    .where(and(eq(recurringExpenseOccurrences.recurringExpenseId, r.id), eq(recurringExpenseOccurrences.status, 'expected')));
  const [handled] = await tx.select({ d: sql<string>`max(${recurringExpenseOccurrences.dueOn})::text` }).from(recurringExpenseOccurrences)
    .where(and(eq(recurringExpenseOccurrences.recurringExpenseId, r.id), inArray(recurringExpenseOccurrences.status, ['paid', 'skipped'])));
  const after = handled?.d ? nextDate(handled.d, specOf(r), anchorOf(r)) : r.nextPaymentOn;
  let next = [pending?.d, after].filter((x): x is string => !!x).sort()[0] ?? null;
  if (next && r.endOn && next > r.endOn) next = null;
  if (next !== r.nextPaymentOn) await updateAudited(tx, recurringExpenses, r, { nextPaymentOn: next }, ctx, 'recurring_expense');
}

async function buildRecurring(tx: Tx, org: string, raw: unknown, ctx: AuditContext, today: string) {
  const input = recurringInputSchema.parse(raw);
  await assertAsset(tx, org, input.currency);
  const cat = await assertInOrg<typeof categories.$inferSelect>(tx, categories, input.categoryId, org, 'categoryId');
  const sub = await assertInOrg<typeof categories.$inferSelect>(tx, categories, input.subcategoryId, org, 'subcategoryId');
  if (cat && (cat.kind !== 'expense' || cat.parentId)) throw badRequest('Choose a top-level expense category', { categoryId: ['Invalid category'] });
  if (sub && (!cat || sub.parentId !== cat.id)) throw badRequest('Subcategory does not belong to the category', { subcategoryId: ['Wrong subcategory'] });
  await assertInOrg(tx, departments, input.departmentId, org, 'departmentId');
  let vendorId = input.vendorId ?? null;
  if (vendorId) await assertInOrg(tx, vendors, vendorId, org, 'vendorId');
  else if (input.vendorName) vendorId = (await findOrCreateVendor(tx, org, input.vendorName, ctx)).id;
  const spec = { interval: input.billingInterval, customDays: input.customIntervalDays ?? null };
  const nextPaymentOn = input.nextPaymentOn ?? firstOnOrAfter(input.startOn, spec, today, input.endOn);
  if (nextPaymentOn && nextPaymentOn < input.startOn) throw badRequest('Next payment is before the start date', { nextPaymentOn: ['Too early'] });
  if (nextPaymentOn && input.endOn && nextPaymentOn > input.endOn) throw badRequest('Next payment is after the end date', { nextPaymentOn: ['Too late'] });
  return {
    name: input.name, amount: input.amount, currency: input.currency,
    categoryId: input.categoryId ?? null, subcategoryId: input.subcategoryId ?? null, departmentId: input.departmentId ?? null, vendorId,
    billingInterval: input.billingInterval, customIntervalDays: input.billingInterval === 'custom' ? input.customIntervalDays ?? null : null,
    startOn: input.startOn, nextPaymentOn: input.status === 'cancelled' ? null : nextPaymentOn, endOn: input.endOn ?? null,
    paymentMethod: input.paymentMethod ?? null, status: input.status, notes: input.notes ?? null,
  };
}

export default async function recurringRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  /** Templates with their monthly cost, plus totals. */
  app.get('/', async (req) => {
    const org = req.auth!.organizationId;
    const today = todayISO();
    await ensureOccurrences(db, org, today);
    const rates = await latestRates(db, org);
    const rows = await db
      .select({ r: recurringExpenses, categoryName: categories.name, departmentName: departments.name, vendorName: vendors.name })
      .from(recurringExpenses)
      .leftJoin(categories, eq(categories.id, recurringExpenses.categoryId))
      .leftJoin(departments, eq(departments.id, recurringExpenses.departmentId))
      .leftJoin(vendors, eq(vendors.id, recurringExpenses.vendorId))
      .where(and(eq(recurringExpenses.organizationId, org), isNull(recurringExpenses.deletedAt)))
      .orderBy(asc(recurringExpenses.status), asc(recurringExpenses.nextPaymentOn), asc(recurringExpenses.name));

    const missingRates = new Set<string>();
    const items = rows.map(({ r, ...names }) => {
      const rate = rates.get(r.currency);
      const monthly = monthlyEquivalent(r.amount, specOf(r));
      if (!rate && r.status === 'active') missingRates.add(r.currency);
      return { ...r, ...names, monthlyAmount: monthly.toFixed(2), monthlyUsd: rate ? Number(monthly.times(rate).toFixed(2)) : null };
    });
    const active = items.filter((i) => i.status === 'active');
    const monthlyUsd = active.reduce((s, i) => s + (i.monthlyUsd ?? 0), 0);
    const byDept = new Map<string, number>();
    for (const i of active) byDept.set(i.departmentName ?? 'Unassigned', (byDept.get(i.departmentName ?? 'Unassigned') ?? 0) + (i.monthlyUsd ?? 0));

    const [upcoming] = await db.execute<{ total: string; n: string }>(sql`
      select coalesce(sum(o.amount * coalesce(r.rate, case when o.currency = 'USD' then 1 end)), 0)::text as total, count(*)::text as n
        from recurring_expense_occurrences o
        join recurring_expenses re on re.id = o.recurring_expense_id and re.deleted_at is null
        left join lateral (select rate from exchange_rates x where x.organization_id = o.organization_id and x.base_code = o.currency and x.quote_code = 'USD' order by rate_date desc limit 1) r on true
       where o.organization_id = ${org} and o.status = 'expected' and o.due_on between ${today} and ${addDays(today, 30)}`);

    return {
      items,
      summary: {
        activeCount: active.length,
        monthlyUsd: Math.round(monthlyUsd * 100) / 100,
        annualUsd: Math.round(monthlyUsd * 12 * 100) / 100,
        upcoming30Usd: Math.round(Number(upcoming!.total) * 100) / 100,
        upcoming30Count: Number(upcoming!.n),
        byDepartment: [...byDept.entries()].map(([name, value]) => ({ name, value: Math.round(value * 100) / 100 })).sort((a, b) => b.value - a.value),
        missingRates: [...missingRates],
      },
    };
  });

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const today = todayISO();
    const row = await db.transaction(async (tx) => {
      const created = await insertAudited<Recurring>(tx, recurringExpenses, { ...(await buildRecurring(tx, org, req.body, ctx, today)), organizationId: org, createdBy: req.auth!.userId }, ctx, 'recurring_expense');
      await ensureOccurrences(tx, org, today);
      return created;
    });
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const today = todayISO();
    return db.transaction(async (tx) => {
      const before = await getOr404<Recurring>(tx, recurringExpenses, id, org, 'Recurring expense');
      const values = await buildRecurring(tx, org, req.body, ctx, today);
      await clearFutureExpected(tx, id, today);
      const row = await updateAudited<Recurring>(tx, recurringExpenses, before, values, ctx, 'recurring_expense');
      await ensureOccurrences(tx, org, today);
      return row;
    });
  });

  /** Pause, resume or cancel without re-sending the whole template. */
  app.post('/:id/status', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const { status } = z.object({ status: z.enum(['active', 'paused', 'cancelled']) }).parse(req.body);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const today = todayISO();
    return db.transaction(async (tx) => {
      const before = await getOr404<Recurring>(tx, recurringExpenses, id, org, 'Recurring expense');
      await clearFutureExpected(tx, id, today);
      const next = status === 'active' ? firstOnOrAfter(before.nextPaymentOn && before.nextPaymentOn > today ? before.nextPaymentOn : before.startOn, specOf(before), today, before.endOn) : null;
      const row = await updateAudited<Recurring>(tx, recurringExpenses, before, { status, nextPaymentOn: status === 'cancelled' ? null : status === 'paused' ? before.nextPaymentOn : next }, ctx, 'recurring_expense');
      await ensureOccurrences(tx, org, today);
      return row;
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<Recurring>(tx, recurringExpenses, id, req.auth!.organizationId, 'Recurring expense');
      await tx.delete(recurringExpenseOccurrences).where(and(eq(recurringExpenseOccurrences.recurringExpenseId, id), eq(recurringExpenseOccurrences.status, 'expected')));
      await softDeleteAudited(tx, recurringExpenses, before, auditCtx(req), 'recurring_expense');
    });
    return { ok: true };
  });

  // ---- Expected payments ------------------------------------------------------------
  app.get('/occurrences', async (req) => {
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional(), status: z.enum(['expected', 'paid', 'skipped']).optional(), recurringId: z.string().uuid().optional() }).parse(req.query);
    const org = req.auth!.organizationId;
    await ensureOccurrences(db, org);
    const conds: SQL[] = [eq(recurringExpenseOccurrences.organizationId, org), isNull(recurringExpenses.deletedAt)];
    if (q.from) conds.push(gte(recurringExpenseOccurrences.dueOn, q.from));
    if (q.to) conds.push(lte(recurringExpenseOccurrences.dueOn, q.to));
    if (q.status) conds.push(eq(recurringExpenseOccurrences.status, q.status));
    if (q.recurringId) conds.push(eq(recurringExpenseOccurrences.recurringExpenseId, q.recurringId));
    const rows = await db
      .select({ o: recurringExpenseOccurrences, name: recurringExpenses.name, recurringStatus: recurringExpenses.status })
      .from(recurringExpenseOccurrences)
      .innerJoin(recurringExpenses, eq(recurringExpenses.id, recurringExpenseOccurrences.recurringExpenseId))
      .where(and(...conds))
      .orderBy(q.status === 'paid' ? desc(recurringExpenseOccurrences.dueOn) : asc(recurringExpenseOccurrences.dueOn))
      .limit(500);
    return rows.map((r) => ({ ...r.o, name: r.name, recurringStatus: r.recurringStatus }));
  });

  /** Mark an expected payment as paid: creates the real expense from the template. */
  app.post('/occurrences/:id/pay', write, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const input = confirmPaymentSchema.parse(req.body ?? {});
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const today = todayISO();
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from recurring_expense_occurrences where id = ${id} for update`);
      const occ = await getOr404<Occurrence>(tx, recurringExpenseOccurrences, id, org, 'Expected payment');
      if (occ.status !== 'expected') throw conflict(`This payment is already ${occ.status}`);
      const r = await getOr404<Recurring>(tx, recurringExpenses, occ.recurringExpenseId, org, 'Recurring expense');
      const values = await buildExpense(tx, org, {
        occurredOn: input.occurredOn ?? (occ.dueOn <= today ? occ.dueOn : today),
        description: r.name, amount: paidAmount(input, occ), currency: input.currency ?? occ.currency, fxRate: input.fxRate ?? null,
        categoryId: r.categoryId, subcategoryId: r.subcategoryId, departmentId: r.departmentId, vendorId: r.vendorId,
        paymentMethod: input.paymentMethod ?? r.paymentMethod, accountId: input.accountId ?? null,
        receiptAttachmentId: input.receiptAttachmentId ?? null, notes: input.notes ?? null, status: 'paid',
      }, ctx);
      const expense = await insertAudited<{ id: string }>(tx, expenses, { ...values, organizationId: org, source: 'manual', createdBy: req.auth!.userId }, ctx, 'expense');
      await updateAudited(tx, recurringExpenseOccurrences, occ, { status: 'paid', expenseId: expense.id }, ctx, 'recurring_occurrence');
      await recomputeNextPayment(tx, r, ctx);
      return expense;
    });
    return reply.code(201).send(result);
  });

  app.post('/occurrences/:id/skip', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const occ = await getOr404<Occurrence>(tx, recurringExpenseOccurrences, id, org, 'Expected payment');
      if (occ.status !== 'expected') throw conflict(`This payment is already ${occ.status}`);
      const row = await updateAudited(tx, recurringExpenseOccurrences, occ, { status: 'skipped' }, ctx, 'recurring_occurrence');
      await recomputeNextPayment(tx, await getOr404<Recurring>(tx, recurringExpenses, occ.recurringExpenseId, org, 'Recurring expense'), ctx);
      return row;
    });
  });

  app.post('/occurrences/:id/unskip', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const occ = await getOr404<Occurrence>(tx, recurringExpenseOccurrences, id, org, 'Expected payment');
      if (occ.status !== 'skipped') throw conflict('Only skipped payments can be restored');
      const row = await updateAudited(tx, recurringExpenseOccurrences, occ, { status: 'expected' }, ctx, 'recurring_occurrence');
      await recomputeNextPayment(tx, await getOr404<Recurring>(tx, recurringExpenses, occ.recurringExpenseId, org, 'Recurring expense'), ctx);
      return row;
    });
  });
}

/** The amount of a confirmed payment: the planned amount unless changed; paid in another currency it must be entered. */
export function paidAmount(input: { amount?: string; currency?: string }, planned: { amount: string; currency: string }): string {
  if (input.amount) return input.amount;
  if (input.currency && input.currency !== planned.currency) {
    throw badRequest(`Enter the amount paid in ${input.currency}`, { amount: [`Enter the amount in ${input.currency}`] });
  }
  return planned.amount;
}

/** Monthly USD totals of scheduled recurring costs between two dates (for forecasts). */
export async function recurringByMonth(db: DbOrTx, org: string, from: string, to: string) {
  const rates = await latestRates(db, org);
  const rows = await db.select().from(recurringExpenses).where(and(
    eq(recurringExpenses.organizationId, org), isNull(recurringExpenses.deletedAt), eq(recurringExpenses.status, 'active'),
  ));
  const out: Record<string, number> = {};
  for (const r of rows) {
    const rate = rates.get(r.currency);
    if (!rate || !r.nextPaymentOn) continue;
    for (const d of occurrencesBetween(r.nextPaymentOn, specOf(r), from, to, r.endOn, 5000, anchorOf(r))) {
      const k = d.slice(0, 7) + '-01';
      out[k] = (out[k] ?? 0) + Number(new Decimal(r.amount).times(rate).toFixed(2));
    }
  }
  return out;
}
