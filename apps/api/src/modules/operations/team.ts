import type { FastifyInstance } from 'fastify';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { employeeInputSchema, enumLabel, PAY_TYPE_SUBCATEGORY, PAY_TYPES, teamPaymentSchema, type BillingInterval, type PayType } from '@metra/shared';
import { monthlyEquivalent, todayISO } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import { categories, departments, employees, expenses } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { conflict } from '../../lib/errors';
import type { AuditContext } from '../../lib/audit';
import { latestRates } from '../../lib/fx';
import { expenseRowCond, signedExpenseUsd } from '../finance/ledger';
import { buildExpense } from '../finance/expenses';
import { periodQuery, resolvePeriod } from './costArea';

const idParam = z.object({ id: z.string().uuid() });
const r2 = (n: number) => Math.round(n * 100) / 100;
type Employee = typeof employees.$inferSelect;

/** The "Team" expense category and the subcategory for a pay type (created if the org removed it). */
async function teamCategory(tx: Tx, org: string, payType: PayType, ctx: AuditContext) {
  const find = (parentId: string | null, name: string) => tx.select().from(categories).where(and(
    eq(categories.organizationId, org), eq(categories.kind, 'expense'),
    parentId ? eq(categories.parentId, parentId) : isNull(categories.parentId),
    sql`lower(${categories.name}) = ${name.toLowerCase()}`,
  )).limit(1);
  let [team] = await find(null, 'Team');
  if (!team) team = await insertAudited(tx, categories, { organizationId: org, kind: 'expense', name: 'Team' }, ctx, 'category');
  const subName = PAY_TYPE_SUBCATEGORY[payType];
  let [sub] = await find(team!.id, subName);
  if (!sub) sub = await insertAudited(tx, categories, { organizationId: org, kind: 'expense', parentId: team!.id, name: subName }, ctx, 'category');
  return { categoryId: team!.id, subcategoryId: sub!.id };
}

const payTypeOf = (subcategory: string | null): PayType | 'other' =>
  (Object.entries(PAY_TYPE_SUBCATEGORY).find(([, n]) => n.toLowerCase() === subcategory?.toLowerCase())?.[0] as PayType | undefined)
  ?? (subcategory?.toLowerCase() === 'freelancers' ? 'contractor' : 'other');

export async function teamRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);

  /**
   * Team overview. Paid = paid expenses linked to a team member (any category), so it can be
   * split by person; the pay type comes from the expense subcategory (Salaries, Bonuses…).
   * Committed monthly cost = active members' agreed pay, normalised to a month.
   */
  app.get('/', async (req) => {
    const q = periodQuery.parse(req.query);
    const org = req.auth!.organizationId;
    const p = resolvePeriod(q);
    const year = `${todayISO().slice(0, 4)}-01-01`;
    const [people, paid, byType, unlinked, rates] = await Promise.all([
      db.select({ e: employees, departmentName: departments.name }).from(employees)
        .leftJoin(departments, eq(departments.id, employees.departmentId))
        .where(and(eq(employees.organizationId, org), isNull(employees.deletedAt))),
      db.execute<{ employee_id: string; period: string; ytd: string; total: string; last_on: string | null }>(sql`
        select e.employee_id::text,
               coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on between ${p.from} and ${p.to}), 0)::text as period,
               coalesce(sum(${signedExpenseUsd}) filter (where e.occurred_on >= ${year}), 0)::text as ytd,
               sum(${signedExpenseUsd})::text as total, max(e.occurred_on)::text as last_on
          from expenses e where e.organization_id = ${org} and e.employee_id is not null and ${expenseRowCond}
         group by e.employee_id`),
      db.execute<{ sub: string | null; value: string }>(sql`
        select sc.name as sub, sum(${signedExpenseUsd})::text as value
          from expenses e left join categories sc on sc.id = e.subcategory_id
         where e.organization_id = ${org} and e.employee_id is not null and ${expenseRowCond} and e.occurred_on between ${p.from} and ${p.to}
         group by 1`),
      db.execute<{ value: string }>(sql`
        select coalesce(sum(${signedExpenseUsd}), 0)::text as value
          from expenses e
         where e.organization_id = ${org} and e.employee_id is null and ${expenseRowCond} and e.occurred_on between ${p.from} and ${p.to}
           and (e.department_id in (select id from departments where lower(name) = 'team') or e.category_id in (select id from categories where lower(name) = 'team'))`),
      latestRates(db, org),
    ]);
    const paidBy = new Map(paid.map((x) => [x.employee_id, x]));
    const items = people.map(({ e, departmentName }) => {
      const pay = paidBy.get(e.id);
      const rate = rates.get(e.compensationCurrency);
      const monthly = e.compensationAmount && e.payInterval
        ? monthlyEquivalent(e.compensationAmount, { interval: e.payInterval as BillingInterval }) : null;
      return {
        ...e, departmentName,
        monthlyCostUsd: monthly === null ? null : rate ? r2(Number(monthly.times(rate).toFixed(2))) : null,
        missingRate: monthly !== null && !rate,
        paidInPeriod: r2(Number(pay?.period ?? 0)), paidYtd: r2(Number(pay?.ytd ?? 0)), paidTotal: r2(Number(pay?.total ?? 0)), lastPaidOn: pay?.last_on ?? null,
      };
    }).sort((a, b) => (a.status === b.status ? a.fullName.localeCompare(b.fullName) : a.status === 'active' ? -1 : 1));
    const active = items.filter((i) => i.status === 'active');
    const types = new Map<string, number>();
    for (const t of byType) types.set(payTypeOf(t.sub), (types.get(payTypeOf(t.sub)) ?? 0) + Number(t.value));
    return {
      period: p,
      items,
      summary: {
        headcount: Object.fromEntries(['employee', 'contractor', 'freelancer', 'partner'].map((k) => [k, active.filter((i) => i.employmentType === k).length])),
        committedMonthlyUsd: r2(active.reduce((s, i) => s + (i.monthlyCostUsd ?? 0), 0)),
        withoutCompensation: active.filter((i) => i.monthlyCostUsd === null && !i.missingRate).length,
        missingRates: [...new Set(active.filter((i) => i.missingRate).map((i) => i.compensationCurrency))],
        paidInPeriod: r2(items.reduce((s, i) => s + i.paidInPeriod, 0)),
        unlinkedTeamSpend: r2(Number(unlinked[0]!.value)),
        byPayType: [...PAY_TYPES, 'other'].map((t) => ({ type: t, name: t === 'other' ? 'Other' : enumLabel(t), value: r2(types.get(t) ?? 0) })).filter((x) => x.value !== 0),
      },
    };
  });
}

export async function employeeRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  const build = async (tx: Tx, org: string, body: unknown) => {
    const input = employeeInputSchema.parse(body);
    await assertInOrg(tx, departments, input.departmentId, org, 'departmentId');
    await assertAsset(tx, org, input.compensationCurrency, 'compensationCurrency');
    return {
      ...input, compensationAmount: input.compensationAmount ?? null, payInterval: input.payInterval ?? null,
      profitSharePercent: input.profitSharePercent ?? null,
      profitShareMinMrr: input.profitSharePercent ? input.profitShareMinMrr ?? null : null,
    };
  };

  app.post('/', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => insertAudited(tx, employees, { ...(await build(tx, org, req.body)), organizationId: org, createdBy: req.auth!.userId }, auditCtx(req), 'employee'));
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Employee>(tx, employees, id, org, 'Team member');
      return updateAudited(tx, employees, before, await build(tx, org, req.body), auditCtx(req), 'employee');
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<Employee>(tx, employees, id, org, 'Team member');
      const [used] = await tx.execute<{ n: string }>(sql`select count(*)::text as n from expenses where employee_id = ${id} and deleted_at is null`);
      if (Number(used!.n) > 0) throw conflict('This person has payments recorded. Mark them inactive instead.');
      await softDeleteAudited(tx, employees, before, auditCtx(req), 'employee');
    });
    return { ok: true };
  });

  /** Record a salary / bonus / commission / contractor payment: creates a paid expense linked to the person. */
  app.post('/:id/pay', write, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const input = teamPaymentSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const row = await db.transaction(async (tx) => {
      const person = await getOr404<Employee>(tx, employees, id, org, 'Team member');
      const cat = await teamCategory(tx, org, input.payType, ctx);
      let departmentId = person.departmentId;
      if (!departmentId) {
        const [team] = await tx.select({ id: departments.id }).from(departments)
          .where(and(eq(departments.organizationId, org), sql`lower(${departments.name}) = 'team'`)).limit(1);
        departmentId = team?.id ?? null;
      }
      const values = await buildExpense(tx, org, {
        occurredOn: input.occurredOn, description: input.description ?? `${enumLabel(input.payType)} — ${person.fullName}`,
        amount: input.amount, currency: input.currency, fxRate: input.fxRate ?? null, ...cat, departmentId, employeeId: person.id,
        paymentMethod: input.paymentMethod ?? null, accountId: input.accountId ?? null, notes: input.notes ?? null, status: 'paid',
        responsiblePerson: null,
      }, ctx);
      return insertAudited(tx, expenses, { ...values, organizationId: org, source: 'manual', createdBy: req.auth!.userId }, ctx, 'expense');
    });
    return reply.code(201).send(row);
  });
}
