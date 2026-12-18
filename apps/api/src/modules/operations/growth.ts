import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { campaignInputSchema, campaignResultInputSchema, contentProjectInputSchema } from '@metra/shared';
import type { Db } from '../../db/client';
import { campaignResults, campaigns, contentProjects } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { getOr404 } from '../../lib/scope';
import { todayISO } from '@metra/finance-engine';
import { conflict, notFound } from '../../lib/errors';
import { areaCond, expenseRowCond, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { costAreaReport, periodQuery, resolvePeriod } from './costArea';

const idParam = z.object({ id: z.string().uuid() });
const r2 = (n: number) => Math.round(n * 100) / 100;
const ratio = (a: number, b: number) => (b > 0 ? r2(a / b) : null);

/**
 * Marketing strategies (campaigns) with what they cost and what they brought:
 *  spend      = paid expenses linked to the strategy
 *  results    = what was noted by hand (audience, sign-ups, paying, money): the effect comes late
 *  background = METRA sign-ups and first payments in the N days after the start vs the N days
 *               before it (N = days since the start, at most 30) — a hint, not proof
 *  cost per sign-up = spend ÷ noted sign-ups
 */
async function campaignList(db: Db, org: string, today = todayISO(), id?: string) {
  const rows = await db.execute<Record<string, string | null>>(sql`
    select c.id::text, c.name, c.platform, c.status::text, c.start_on::text, c.end_on::text, c.budget_usd::text, c.notes,
           c.links::text as links, c.outcome, c.conclusion, c.created_at::text,
           coalesce((select sum(${signedExpenseUsd}) from expenses e where e.campaign_id = c.id and ${expenseRowCond}), 0)::text as spend,
           (select count(*) from expenses e where e.campaign_id = c.id and ${expenseRowCond})::text as expense_count,
           (select count(*) from customers cu where cu.campaign_id = c.id and cu.deleted_at is null)::text as acquired,
           (select count(*) from customers cu where cu.campaign_id = c.id and cu.deleted_at is null and cu.status in ('active','past_due'))::text as paying_customers,
           coalesce((select sum(${signedRevenueUsd}) from payments p join customers cu on cu.id = p.customer_id
                      where cu.campaign_id = c.id and cu.deleted_at is null and ${revenueRowCond}), 0)::text as customer_revenue,
           r.n::text as result_count, r.audience::text, r.signups::text, r.paying::text, r.revenue::text, r.last_on::text,
           b.days::text as bg_days,
           (select sum(signups) from metra_signups_daily s where s.organization_id = c.organization_id
              and s.day between c.start_on - b.days and c.start_on - 1)::text as bg_before,
           (select sum(signups) from metra_signups_daily s where s.organization_id = c.organization_id
              and s.day between c.start_on and c.start_on + b.days - 1)::text as bg_after,
           (select count(*) from (select metra_user_id, min(occurred_at) f from metra_topups t where t.organization_id = c.organization_id group by 1) x
             where (x.f at time zone 'UTC')::date between c.start_on - b.days and c.start_on - 1)::text as fp_before,
           (select count(*) from (select metra_user_id, min(occurred_at) f from metra_topups t where t.organization_id = c.organization_id group by 1) x
             where (x.f at time zone 'UTC')::date between c.start_on and c.start_on + b.days - 1)::text as fp_after,
           (select count(*) > 0 from metra_signups_daily s where s.organization_id = c.organization_id) as has_signups
      from campaigns c
      left join lateral (
        select count(*) as n, sum(audience) as audience, sum(signups) as signups, sum(paying) as paying, sum(revenue_usd) as revenue, max(observed_on) as last_on
          from campaign_results cr where cr.campaign_id = c.id and cr.deleted_at is null) r on true
      left join lateral (
        select case when c.start_on is null or c.start_on > ${today}::date then null
                    else least(30, ${today}::date - c.start_on + 1) end as days) b on true
     where c.organization_id = ${org} and c.deleted_at is null ${id ? sql`and c.id = ${id}` : sql``}
     order by case c.status when 'active' then 0 when 'draft' then 1 when 'paused' then 2 else 3 end, c.start_on desc nulls last, c.name`);
  return rows.map((r) => {
    const spend = r2(Number(r.spend)), budget = r.budget_usd === null ? null : Number(r.budget_usd);
    const n = (v: string | null | undefined) => (v == null ? null : Number(v));
    const signups = n(r.signups);
    const bgDays = n(r.bg_days);
    const hasSignups = String(r.has_signups) === 'true';
    return {
      id: r.id!, name: r.name!, platform: r.platform, status: r.status!, startOn: r.start_on, endOn: r.end_on, budgetUsd: budget, notes: r.notes,
      links: JSON.parse(r.links ?? '[]') as Array<{ label: string | null; url: string }>,
      outcome: r.outcome as 'worked' | 'did_not_work' | 'unclear' | null, conclusion: r.conclusion, createdAt: r.created_at,
      spend, expenseCount: Number(r.expense_count), budgetUsedPct: budget ? r2((spend / budget) * 100) : null,
      results: {
        count: Number(r.result_count ?? 0), audience: n(r.audience), signups, paying: n(r.paying),
        revenue: r.revenue === null ? null : r2(Number(r.revenue)), lastOn: r.last_on,
      },
      costPerSignup: signups && spend > 0 ? r2(spend / signups) : null,
      costPerPaying: n(r.paying) && spend > 0 ? r2(spend / n(r.paying)!) : null,
      background: bgDays && hasSignups ? {
        days: bgDays,
        signupsBefore: Number(r.bg_before ?? 0), signupsAfter: Number(r.bg_after ?? 0),
        firstPaymentsBefore: Number(r.fp_before ?? 0), firstPaymentsAfter: Number(r.fp_after ?? 0),
      } : null,
      // Hub customers linked to the campaign (kept for organizations that record customers here).
      acquired: Number(r.acquired), paying: Number(r.paying_customers), revenue: r2(Number(r.customer_revenue)),
    };
  });
}

async function projectList(db: Db, org: string) {
  const rows = await db.execute<Record<string, string | null>>(sql`
    select cp.id::text, cp.name, cp.content_type, cp.status::text, cp.start_on::text, cp.due_on::text, cp.budget_usd::text, cp.notes,
           coalesce((select sum(${signedExpenseUsd}) from expenses e where e.content_project_id = cp.id and ${expenseRowCond}), 0)::text as spent,
           (select count(*) from expenses e where e.content_project_id = cp.id and ${expenseRowCond})::text as n,
           coalesce((select sum(pe.amount_usd_est) from (
              select pe.amount * coalesce((select rate from exchange_rates x where x.organization_id = pe.organization_id and x.base_code = pe.currency and x.quote_code = 'USD' order by rate_date desc limit 1),
                                          case when pe.currency = 'USD' then 1 end) as amount_usd_est
                from planned_expenses pe where pe.content_project_id = cp.id and pe.deleted_at is null and pe.status in ('planned','approved','due')) pe), 0)::text as planned,
           (select string_agg(distinct v.name, ', ') from expenses e join vendors v on v.id = e.vendor_id where e.content_project_id = cp.id and ${expenseRowCond}) as people
      from content_projects cp where cp.organization_id = ${org} and cp.deleted_at is null
     order by case cp.status when 'in_progress' then 0 when 'planned' then 1 else 2 end, cp.due_on nulls last, cp.name`);
  return rows.map((r) => {
    const spent = r2(Number(r.spent)), budget = r.budget_usd === null ? null : Number(r.budget_usd), planned = r2(Number(r.planned));
    return {
      id: r.id!, name: r.name!, contentType: r.content_type, status: r.status!, startOn: r.start_on, dueOn: r.due_on, budgetUsd: budget, notes: r.notes,
      spent, planned, expenseCount: Number(r.n), people: r.people,
      remaining: budget === null ? null : r2(budget - spent),
      budgetUsedPct: budget ? r2((spent / budget) * 100) : null,
    };
  });
}

export async function marketingRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => {
    const q = periodQuery.parse(req.query);
    const org = req.auth!.organizationId;
    const p = resolvePeriod(q);
    const [report, list, platforms, sources] = await Promise.all([
      costAreaReport(db, org, 'marketing', q),
      campaignList(db, org),
      db.execute<{ name: string; value: string }>(sql`
        select coalesce(nullif(c.platform, ''), 'No platform') as name, sum(${signedExpenseUsd})::text as value
          from expenses e join campaigns c on c.id = e.campaign_id
         where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on between ${p.from} and ${p.to}
         group by 1 order by sum(${signedExpenseUsd}) desc`),
      db.execute<{ name: string; n: string }>(sql`
        select coalesce(nullif(c.name, ''), nullif(cu.acquisition_source, ''), 'Unknown') as name, count(*)::text as n
          from customers cu left join campaigns c on c.id = cu.campaign_id
         where cu.organization_id = ${org} and cu.deleted_at is null
           and coalesce(cu.converted_on, cu.registered_on) between ${p.from} and ${p.to}
         group by 1 order by count(*) desc`),
    ]);
    const spend = list.reduce((s, c) => s + c.spend, 0);
    const signups = list.reduce((s, c) => s + (c.results.signups ?? 0), 0), paying = list.reduce((s, c) => s + (c.results.paying ?? 0), 0);
    const revenue = list.reduce((s, c) => s + (c.results.revenue ?? 0), 0);
    return {
      ...report,
      campaigns: list,
      campaignTotals: {
        spend: r2(spend), signups, paying, revenue: r2(revenue),
        costPerSignup: signups && spend > 0 ? r2(spend / signups) : null, roas: ratio(revenue, spend),
        active: list.filter((c) => c.status === 'active').length, planned: list.filter((c) => c.status === 'draft').length,
        worked: list.filter((c) => c.outcome === 'worked').length, didNotWork: list.filter((c) => c.outcome === 'did_not_work').length,
      },
      byPlatform: platforms.map((x) => ({ name: x.name, value: r2(Number(x.value)) })),
      newCustomersBySource: sources.map((x) => ({ name: x.name, value: Number(x.n) })),
    };
  });
}

export async function contentRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => {
    const q = periodQuery.parse(req.query);
    const org = req.auth!.organizationId;
    const [report, projects] = await Promise.all([costAreaReport(db, org, 'content', q), projectList(db, org)]);
    return { ...report, projects };
  });
}

export async function infrastructureRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => {
    const q = periodQuery.parse(req.query);
    const org = req.auth!.organizationId;
    const p = resolvePeriod(q);
    const [report, byProduct] = await Promise.all([
      costAreaReport(db, org, 'infrastructure', q),
      db.execute<{ name: string; value: string }>(sql`
        select coalesce(pr.name, 'Shared (no product)') as name, sum(${signedExpenseUsd})::text as value
          from expenses e left join products pr on pr.id = e.product_id
         where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on between ${p.from} and ${p.to}
           and ${areaCond('infrastructure')}
         group by 1 order by sum(${signedExpenseUsd}) desc`),
    ]);
    return { ...report, byProduct: byProduct.map((x) => ({ name: x.name, value: r2(Number(x.value)) })) };
  });
}

/** CRUD for campaigns and content projects (same shape). */
export async function campaignRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };
  app.get('/', async (req) => campaignList(db, req.auth!.organizationId));
  /** One strategy with its notes over time, the expenses it caused and METRA sign-ups per week around it. */
  app.get('/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const [c] = await campaignList(db, org, todayISO(), id);
    if (!c) throw notFound('Campaign');
    const [results, expenses, weekly] = await Promise.all([
      db.execute<Record<string, string | null>>(sql`
        select id::text, observed_on::text, audience, signups, paying, revenue_usd::text as revenue, note, created_at::text
          from campaign_results where campaign_id = ${id} and organization_id = ${org} and deleted_at is null order by observed_on desc, created_at desc`),
      db.execute<Record<string, string | null>>(sql`
        select e.id::text, e.occurred_on::text, e.description, ${signedExpenseUsd}::text as usd, v.name as vendor
          from expenses e left join vendors v on v.id = e.vendor_id
         where e.campaign_id = ${id} and e.organization_id = ${org} and ${expenseRowCond} order by e.occurred_on desc limit 200`),
      c.startOn ? db.execute<{ week: string; signups: string; deposited: string }>(sql`
        select date_trunc('week', day)::date::text as week, sum(signups)::text as signups, sum(deposited)::text as deposited
          from metra_signups_daily where organization_id = ${org}
           and day between (${c.startOn}::date - 56) and least(${todayISO()}::date, ${c.startOn}::date + 112)
         group by 1 order by 1`) : Promise.resolve([]),
    ]);
    return {
      ...c,
      resultLog: results.map((r) => ({
        id: r.id!, observedOn: r.observed_on!, audience: r.audience === null ? null : Number(r.audience), signups: r.signups === null ? null : Number(r.signups),
        paying: r.paying === null ? null : Number(r.paying), revenueUsd: r.revenue === null ? null : r2(Number(r.revenue)), note: r.note,
      })),
      expenses: expenses.map((e) => ({ id: e.id!, occurredOn: e.occurred_on!, description: e.description, vendor: e.vendor, amountUsd: r2(Number(e.usd)) })),
      weeklySignups: weekly.map((w) => ({ week: w.week, signups: Number(w.signups), deposited: Number(w.deposited) })),
    };
  });
  app.post('/:id/results', write, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const input = campaignResultInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      await getOr404(tx, campaigns, id, org, 'Campaign');
      return insertAudited(tx, campaignResults, { ...input, campaignId: id, organizationId: org, createdBy: req.auth!.userId }, auditCtx(req), 'campaign_result');
    });
    return reply.code(201).send(row);
  });
  const resultParams = z.object({ id: z.string().uuid(), resultId: z.string().uuid() });
  const resultOf = async (tx: Parameters<Parameters<Db['transaction']>[0]>[0], p: z.infer<typeof resultParams>, org: string) => {
    const before = await getOr404<typeof campaignResults.$inferSelect>(tx, campaignResults, p.resultId, org, 'Result');
    if (before.campaignId !== p.id) throw notFound('Result');
    return before;
  };
  app.put('/:id/results/:resultId', write, async (req) => {
    const p = resultParams.parse(req.params);
    const input = campaignResultInputSchema.parse(req.body);
    return db.transaction(async (tx) => updateAudited(tx, campaignResults, await resultOf(tx, p, req.auth!.organizationId), input, auditCtx(req), 'campaign_result'));
  });
  app.delete('/:id/results/:resultId', write, async (req) => {
    const p = resultParams.parse(req.params);
    await db.transaction(async (tx) => softDeleteAudited(tx, campaignResults, await resultOf(tx, p, req.auth!.organizationId), auditCtx(req), 'campaign_result'));
    return { ok: true };
  });
  app.post('/', write, async (req, reply) => {
    const input = campaignInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction((tx) => insertAudited(tx, campaigns, { ...input, organizationId: org, createdBy: req.auth!.userId }, auditCtx(req), 'campaign'));
    return reply.code(201).send(row);
  });
  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = campaignInputSchema.parse(req.body);
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof campaigns.$inferSelect>(tx, campaigns, id, req.auth!.organizationId, 'Campaign');
      return updateAudited(tx, campaigns, before, input, auditCtx(req), 'campaign');
    });
  });
  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<typeof campaigns.$inferSelect>(tx, campaigns, id, req.auth!.organizationId, 'Campaign');
      const [used] = await tx.execute<{ n: string }>(sql`
        select (select count(*) from expenses where campaign_id = ${id} and deleted_at is null)
             + (select count(*) from customers where campaign_id = ${id} and deleted_at is null)
             + (select count(*) from planned_expenses where campaign_id = ${id} and deleted_at is null) as n`);
      if (Number(used!.n) > 0) throw conflict('This strategy has expenses or customers linked. Mark it completed or cancelled instead.');
      await softDeleteAudited(tx, campaigns, before, auditCtx(req), 'campaign');
    });
    return { ok: true };
  });
}

export async function contentProjectRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };
  app.get('/', async (req) => projectList(db, req.auth!.organizationId));
  app.post('/', write, async (req, reply) => {
    const input = contentProjectInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction((tx) => insertAudited(tx, contentProjects, { ...input, organizationId: org, createdBy: req.auth!.userId }, auditCtx(req), 'content_project'));
    return reply.code(201).send(row);
  });
  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = contentProjectInputSchema.parse(req.body);
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof contentProjects.$inferSelect>(tx, contentProjects, id, req.auth!.organizationId, 'Project');
      return updateAudited(tx, contentProjects, before, input, auditCtx(req), 'content_project');
    });
  });
  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<typeof contentProjects.$inferSelect>(tx, contentProjects, id, req.auth!.organizationId, 'Project');
      const [used] = await tx.execute<{ n: string }>(sql`
        select (select count(*) from expenses where content_project_id = ${id} and deleted_at is null)
             + (select count(*) from planned_expenses where content_project_id = ${id} and deleted_at is null) as n`);
      if (Number(used!.n) > 0) throw conflict('This project has expenses linked. Mark it completed or cancelled instead.');
      await softDeleteAudited(tx, contentProjects, before, auditCtx(req), 'content_project');
    });
    return { ok: true };
  });
}
