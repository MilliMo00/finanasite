import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { campaignInputSchema, contentProjectInputSchema } from '@metra/shared';
import type { Db } from '../../db/client';
import { campaigns, contentProjects } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { getOr404 } from '../../lib/scope';
import { conflict } from '../../lib/errors';
import { areaCond, expenseRowCond, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { costAreaReport, periodQuery, resolvePeriod } from './costArea';

const idParam = z.object({ id: z.string().uuid() });
const r2 = (n: number) => Math.round(n * 100) / 100;
const ratio = (a: number, b: number) => (b > 0 ? r2(a / b) : null);

/**
 * Campaign performance (lifetime of the campaign):
 *  spend    = paid expenses linked to the campaign
 *  acquired = customers whose acquisition campaign is this one
 *  revenue  = revenue (Revenue KPI definition) from those customers
 *  CAC = spend ÷ acquired · ROAS = revenue ÷ spend · ROI = (revenue − spend) ÷ spend
 */
async function campaignList(db: Db, org: string) {
  const rows = await db.execute<Record<string, string | null>>(sql`
    select c.id::text, c.name, c.platform, c.status::text, c.start_on::text, c.end_on::text, c.budget_usd::text, c.notes,
           coalesce((select sum(${signedExpenseUsd}) from expenses e where e.campaign_id = c.id and ${expenseRowCond}), 0)::text as spend,
           (select count(*) from customers cu where cu.campaign_id = c.id and cu.deleted_at is null)::text as acquired,
           (select count(*) from customers cu where cu.campaign_id = c.id and cu.deleted_at is null and cu.status in ('active','past_due'))::text as paying,
           coalesce((select sum(${signedRevenueUsd}) from payments p join customers cu on cu.id = p.customer_id
                      where cu.campaign_id = c.id and cu.deleted_at is null and ${revenueRowCond}), 0)::text as revenue
      from campaigns c where c.organization_id = ${org} and c.deleted_at is null
     order by case c.status when 'active' then 0 when 'draft' then 1 when 'paused' then 2 else 3 end, c.start_on desc nulls last, c.name`);
  return rows.map((r) => {
    const spend = r2(Number(r.spend)), revenue = r2(Number(r.revenue)), acquired = Number(r.acquired), budget = r.budget_usd === null ? null : Number(r.budget_usd);
    return {
      id: r.id!, name: r.name!, platform: r.platform, status: r.status!, startOn: r.start_on, endOn: r.end_on, budgetUsd: budget, notes: r.notes,
      spend, acquired, paying: Number(r.paying), revenue,
      budgetUsedPct: budget ? r2((spend / budget) * 100) : null,
      cac: acquired && spend > 0 ? r2(spend / acquired) : null,
      roas: ratio(revenue, spend),
      roiPct: spend > 0 ? r2(((revenue - spend) / spend) * 100) : null,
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
    const spend = list.reduce((s, c) => s + c.spend, 0), revenue = list.reduce((s, c) => s + c.revenue, 0), acquired = list.reduce((s, c) => s + c.acquired, 0);
    return {
      ...report,
      campaigns: list,
      campaignTotals: { spend: r2(spend), revenue: r2(revenue), acquired, roas: ratio(revenue, spend), cac: acquired && spend > 0 ? r2(spend / acquired) : null },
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
      if (Number(used!.n) > 0) throw conflict('This campaign has expenses or customers linked. Mark it completed or cancelled instead.');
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
