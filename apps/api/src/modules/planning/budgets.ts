import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { budgetCopySchema, budgetUpsertSchema, monthKey } from '@metra/shared';
import { todayISO } from '@metra/finance-engine';
import type { Db, DbOrTx } from '../../db/client';
import { budgets, departments } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, updateAudited } from '../../lib/audited';
import { writeAudit } from '../../lib/audit';
import { assertInOrg } from '../../lib/scope';
import { expenseRowCond, signedExpenseUsd } from '../finance/ledger';
import { ensureOccurrences } from './recurring';

type Row = Record<string, string | null>;
const first = (m: string) => `${m}-01`;

/**
 * Budget vs actual per department for a month.
 *  actual    = paid expenses in the month (ledger definition)
 *  committed = open planned expenses + expected recurring payments due in the month
 *  remaining = budget − actual ; variance = actual − budget (positive = over budget)
 */
export async function budgetMonth(db: DbOrTx, org: string, month: string) {
  await ensureOccurrences(db, org);
  const m = first(month);
  const rows = await db.execute<Row>(sql`
    with actual as (
      select e.department_id, sum(${signedExpenseUsd}) as v from expenses e
       where e.organization_id = ${org} and ${expenseRowCond} and date_trunc('month', e.occurred_on) = ${m}::date
       group by 1),
    rate as (
      select distinct on (base_code) base_code, rate from exchange_rates
       where organization_id = ${org} and quote_code = 'USD' order by base_code, rate_date desc),
    committed as (
      select department_id, sum(v) as v from (
        select p.department_id, p.amount * coalesce(r.rate, 0) as v from planned_expenses p left join rate r on r.base_code = p.currency
         where p.organization_id = ${org} and p.deleted_at is null and p.status in ('planned','approved','due')
           and date_trunc('month', p.due_on) = ${m}::date
        union all
        select re.department_id, o.amount * coalesce(r.rate, 0) from recurring_expense_occurrences o
          join recurring_expenses re on re.id = o.recurring_expense_id and re.deleted_at is null
          left join rate r on r.base_code = o.currency
         where o.organization_id = ${org} and o.status = 'expected' and date_trunc('month', o.due_on) = ${m}::date
      ) x group by 1)
    select d.id::text as department_id, d.name, d.is_archived::text as archived, b.id::text as budget_id, b.amount_usd::text as budget, b.notes,
           coalesce(a.v, 0)::text as actual, coalesce(c.v, 0)::text as committed
      from departments d
      left join budgets b on b.department_id = d.id and b.month = ${m}::date
      left join actual a on a.department_id = d.id
      left join committed c on c.department_id = d.id
     where d.organization_id = ${org}
    union all
    select null, 'Unassigned', 'false', null, null, null, coalesce((select v from actual where department_id is null), 0)::text,
           coalesce((select v from committed where department_id is null), 0)::text`);

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const lines = rows
    .map((r) => {
      const budget = r.budget === null ? null : Number(r.budget);
      const actual = r2(Number(r.actual));
      const committed = r2(Number(r.committed));
      return {
        departmentId: r.department_id, name: r.name!, archived: r.archived === 'true', budgetId: r.budget_id, notes: r.notes,
        budget, actual, committed,
        remaining: budget === null ? null : r2(budget - actual),
        variance: budget === null ? null : r2(actual - budget),
        variancePct: budget ? r2(((actual - budget) / budget) * 100) : null,
        projected: r2(actual + committed),
      };
    })
    .filter((l) => !(l.departmentId === null && l.actual === 0 && l.committed === 0))
    .filter((l) => !l.archived || l.budget !== null || l.actual !== 0);
  const sum = (k: 'actual' | 'committed') => r2(lines.reduce((s, l) => s + l[k], 0));
  const budgeted = lines.filter((l) => l.budget !== null);
  return {
    month,
    lines,
    totals: {
      budget: r2(budgeted.reduce((s, l) => s + (l.budget ?? 0), 0)),
      actualBudgeted: r2(budgeted.reduce((s, l) => s + l.actual, 0)),
      actual: sum('actual'),
      committed: sum('committed'),
      overBudgetCount: budgeted.filter((l) => (l.variance ?? 0) > 0).length,
    },
  };
}

export default async function budgetRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  app.get('/', async (req) => {
    const q = z.object({ month: monthKey.default(todayISO().slice(0, 7)) }).parse(req.query);
    return budgetMonth(db, req.auth!.organizationId, q.month);
  });

  /** Budget vs actual for every month of a year (overview grid). */
  app.get('/year', async (req) => {
    const q = z.object({ year: z.coerce.number().int().min(2000).max(2100).default(Number(todayISO().slice(0, 4))) }).parse(req.query);
    const org = req.auth!.organizationId;
    const rows = await db.execute<Row>(sql`
      with months as (select generate_series(make_date(${q.year}, 1, 1), make_date(${q.year}, 12, 1), interval '1 month')::date as m),
      actual as (
        select date_trunc('month', e.occurred_on)::date as m, sum(${signedExpenseUsd}) as v from expenses e
         where e.organization_id = ${org} and ${expenseRowCond} and extract(year from e.occurred_on) = ${q.year} group by 1),
      bud as (select month as m, sum(amount_usd) as v from budgets where organization_id = ${org} and extract(year from month) = ${q.year} group by 1)
      select months.m::text as month, bud.v::text as budget, coalesce(actual.v, 0)::text as actual
        from months left join bud on bud.m = months.m left join actual on actual.m = months.m order by months.m`);
    return rows.map((r) => ({ month: r.month!, budget: r.budget === null ? null : Number(r.budget), actual: Math.round(Number(r.actual) * 100) / 100 }));
  });

  /** Set (or clear) one department's budget for a month. */
  app.put('/', write, async (req) => {
    const input = budgetUpsertSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    await db.transaction(async (tx) => {
      await assertInOrg(tx, departments, input.departmentId, org, 'departmentId');
      const [existing] = await tx.select().from(budgets).where(and(eq(budgets.organizationId, org), eq(budgets.departmentId, input.departmentId), eq(budgets.month, first(input.month))));
      if (input.amountUsd === null || input.amountUsd === undefined) {
        if (existing) {
          await tx.delete(budgets).where(eq(budgets.id, existing.id));
          await writeAudit(tx, ctx, { action: 'delete', entityType: 'budget', entityId: existing.id, before: existing });
        }
        return;
      }
      if (existing) await updateAudited(tx, budgets, existing, { amountUsd: input.amountUsd, notes: input.notes ?? existing.notes }, ctx, 'budget');
      else await insertAudited(tx, budgets, { organizationId: org, departmentId: input.departmentId, month: first(input.month), amountUsd: input.amountUsd, notes: input.notes ?? null, createdBy: req.auth!.userId }, ctx, 'budget');
    });
    return budgetMonth(db, org, input.month);
  });

  /** Copy all budgets of one month into another. */
  app.post('/copy', write, async (req) => {
    const input = budgetCopySchema.parse(req.body);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    await db.transaction(async (tx) => {
      const src = await tx.select().from(budgets).where(and(eq(budgets.organizationId, org), eq(budgets.month, first(input.fromMonth))));
      for (const b of src) {
        const [existing] = await tx.select().from(budgets).where(and(eq(budgets.organizationId, org), eq(budgets.departmentId, b.departmentId), eq(budgets.month, first(input.toMonth))));
        if (existing && !input.overwrite) continue;
        if (existing) await updateAudited(tx, budgets, existing, { amountUsd: b.amountUsd }, ctx, 'budget');
        else await insertAudited(tx, budgets, { organizationId: org, departmentId: b.departmentId, month: first(input.toMonth), amountUsd: b.amountUsd, notes: b.notes, createdBy: req.auth!.userId }, ctx, 'budget');
      }
    });
    return budgetMonth(db, org, input.toMonth);
  });
}
