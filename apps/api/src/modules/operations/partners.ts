import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { buildPayback } from './payback';
import { z } from 'zod';
import {
  contributionInputSchema, distributionInputSchema, distributionPaySchema, isoDate, partnerInputSchema,
} from '@metra/shared';
import { allocateProfit, Decimal, todayISO } from '@metra/finance-engine';
import type { Db, DbOrTx, Tx } from '../../db/client';
import { distributionAllocations, distributions, financialAccounts, partnerContributions, partners } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { writeAudit } from '../../lib/audit';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { badRequest, conflict } from '../../lib/errors';
import { resolveFxRate } from '../../lib/fx';
import { profitFor } from '../finance/ledger';

const idParam = z.object({ id: z.string().uuid() });
type Partner = typeof partners.$inferSelect;
type Distribution = typeof distributions.$inferSelect;
type Contribution = typeof partnerContributions.$inferSelect;
type Account = typeof financialAccounts.$inferSelect;

/** Build the full, reproducible calculation for a distribution. Nothing is paid by this. */
async function calculate(db: DbOrTx, org: string, input: z.infer<typeof distributionInputSchema>) {
  const active = await db.select().from(partners).where(and(eq(partners.organizationId, org), isNull(partners.deletedAt))).orderBy(asc(partners.name));
  const shares = input.shares ?? active.filter((p) => p.isActive && Number(p.sharePercent) > 0).map((p) => ({ partnerId: p.id, sharePercent: p.sharePercent }));
  for (const s of shares) if (!active.some((p) => p.id === s.partnerId)) throw badRequest('Unknown partner in shares', { shares: ['Unknown partner'] });
  if (!shares.length) throw badRequest('No partner has a share. Set partner percentages first.', { shares: ['No partners'] });
  const p = await profitFor(db, org, input.periodStart, input.periodEnd);
  let calc;
  try {
    calc = allocateProfit(p.profit, input.retainedPercent, shares);
  } catch (e) {
    throw badRequest((e as Error).message, { shares: [(e as Error).message] });
  }
  const names = new Map(active.map((x) => [x.id, x.name]));
  return {
    period: { start: input.periodStart, end: input.periodEnd, incomplete: input.periodEnd >= todayISO() },
    profit: p,
    ...calc,
    allocations: calc.allocations.map((a) => ({ ...a, partnerName: names.get(a.partnerId) ?? '' })),
    computedAt: new Date().toISOString(),
  };
}

async function assertNoOverlap(tx: DbOrTx, org: string, start: string, end: string, exceptId?: string) {
  const [hit] = await tx.select({ id: distributions.id, s: distributions.periodStart, e: distributions.periodEnd }).from(distributions).where(and(
    eq(distributions.organizationId, org), isNull(distributions.deletedAt), ne(distributions.status, 'cancelled'),
    sql`${distributions.periodStart} <= ${end} and ${distributions.periodEnd} >= ${start}`,
    exceptId ? ne(distributions.id, exceptId) : undefined,
  )).limit(1);
  if (hit) throw conflict(`Profit for ${hit.s} – ${hit.e} is already in another distribution. A period can only be distributed once.`);
}

/** Replace a draft's numbers and allocation rows with a fresh calculation. */
async function writeCalculation(tx: Tx, org: string, d: Distribution, calc: Awaited<ReturnType<typeof calculate>>, input: z.infer<typeof distributionInputSchema>, ctx: ReturnType<typeof auditCtx>) {
  const row = await updateAudited<Distribution>(tx, distributions, d, {
    periodStart: input.periodStart, periodEnd: input.periodEnd, netProfitUsd: calc.netProfit, retainedPercent: String(input.retainedPercent),
    retainedUsd: calc.retained, distributableUsd: calc.distributable, calculation: calc, notes: input.notes ?? d.notes,
  }, ctx, 'distribution');
  await tx.delete(distributionAllocations).where(eq(distributionAllocations.distributionId, d.id));
  await tx.insert(distributionAllocations).values(calc.allocations.map((a) => ({
    organizationId: org, distributionId: d.id, partnerId: a.partnerId, sharePercent: a.sharePercent, amountUsd: a.amount,
  })));
  return row;
}

const inputFrom = (d: Distribution) => {
  const c = d.calculation as { allocations?: Array<{ partnerId: string; sharePercent: string }> };
  return distributionInputSchema.parse({
    periodStart: d.periodStart, periodEnd: d.periodEnd, retainedPercent: Number(d.retainedPercent), notes: d.notes,
    shares: c.allocations?.map((a) => ({ partnerId: a.partnerId, sharePercent: Number(a.sharePercent) })),
  });
};

export async function partnerRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  /**
   * Partners overview. Retained earnings = all-time net profit − paid distributions.
   * Contributions are capital, not revenue; distributions are not operating expenses.
   */
  app.get('/', async (req) => {
    const org = req.auth!.organizationId;
    const [list, contribs, dists, allocs, perPartner, allTime] = await Promise.all([
      db.select().from(partners).where(and(eq(partners.organizationId, org), isNull(partners.deletedAt))).orderBy(desc(partners.isActive), asc(partners.name)),
      db.select({ c: partnerContributions, partnerName: partners.name, accountName: financialAccounts.name }).from(partnerContributions)
        .innerJoin(partners, eq(partners.id, partnerContributions.partnerId))
        .leftJoin(financialAccounts, eq(financialAccounts.id, partnerContributions.accountId))
        .where(and(eq(partnerContributions.organizationId, org), isNull(partnerContributions.deletedAt)))
        .orderBy(desc(partnerContributions.occurredOn)).limit(200),
      db.select().from(distributions).where(and(eq(distributions.organizationId, org), isNull(distributions.deletedAt))).orderBy(desc(distributions.periodEnd)),
      db.select({ a: distributionAllocations, partnerName: partners.name }).from(distributionAllocations)
        .innerJoin(partners, eq(partners.id, distributionAllocations.partnerId))
        .where(eq(distributionAllocations.organizationId, org)),
      db.execute<{ partner_id: string; contributed: string; distributed: string; pending: string }>(sql`
        select p.id::text as partner_id,
               coalesce((select sum(amount_usd) from partner_contributions c where c.partner_id = p.id and c.deleted_at is null), 0)::text as contributed,
               coalesce((select sum(da.amount_usd) from distribution_allocations da join distributions d on d.id = da.distribution_id
                          where da.partner_id = p.id and d.status = 'paid' and d.deleted_at is null), 0)::text as distributed,
               coalesce((select sum(da.amount_usd) from distribution_allocations da join distributions d on d.id = da.distribution_id
                          where da.partner_id = p.id and d.status = 'approved' and d.deleted_at is null), 0)::text as pending
          from partners p where p.organization_id = ${org} and p.deleted_at is null`),
      profitFor(db, org),
    ]);
    const totals = new Map(perPartner.map((x) => [x.partner_id, x]));
    const paidOut = dists.filter((d) => d.status === 'paid').reduce((s, d) => s.plus(allocs.filter((a) => a.a.distributionId === d.id).reduce((t, a) => t.plus(a.a.amountUsd), new Decimal(0))), new Decimal(0));
    const shareTotal = list.filter((p) => p.isActive).reduce((s, p) => s.plus(p.sharePercent), new Decimal(0));
    return {
      partners: list.map((p) => ({
        ...p, contributedUsd: Number(totals.get(p.id)?.contributed ?? 0), distributedUsd: Number(totals.get(p.id)?.distributed ?? 0), pendingUsd: Number(totals.get(p.id)?.pending ?? 0),
      })),
      contributions: contribs.map((r) => ({ ...r.c, partnerName: r.partnerName, accountName: r.accountName })),
      distributions: dists.map((d) => ({ ...d, allocations: allocs.filter((a) => a.a.distributionId === d.id).map((a) => ({ ...a.a, partnerName: a.partnerName })) })),
      summary: {
        activeShareTotal: Number(shareTotal.toFixed(4)),
        allTimeProfitUsd: Number(allTime.profit),
        distributedUsd: Number(paidOut.toFixed(2)),
        retainedEarningsUsd: Number(new Decimal(allTime.profit).minus(paidOut).toFixed(2)),
        contributedUsd: Number(perPartner.reduce((s, x) => s.plus(x.contributed), new Decimal(0)).toFixed(2)),
      },
    };
  });

  /** Payback: owners' contributions against the net profit earned since the start. */
  app.get('/payback', async (req) => buildPayback(db, req.auth!.organizationId, todayISO()));

  // ---- Partners ---------------------------------------------------------------------
  const checkShares = async (tx: DbOrTx, org: string, share: number, active: boolean, exceptId?: string) => {
    if (!active) return;
    const [row] = await tx.execute<{ s: string }>(sql`
      select coalesce(sum(share_percent), 0)::text as s from partners
       where organization_id = ${org} and deleted_at is null and is_active ${exceptId ? sql`and id <> ${exceptId}` : sql``}`);
    if (Number(row!.s) + share > 100.0001) {
      throw badRequest(`Active partner shares would total ${Number(row!.s) + share}% — the maximum is 100%.`, { sharePercent: [`At most ${Math.max(0, 100 - Number(row!.s))}%`] });
    }
  };

  app.post('/', write, async (req, reply) => {
    const input = partnerInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      await checkShares(tx, org, input.sharePercent, input.isActive);
      return insertAudited(tx, partners, { ...input, sharePercent: String(input.sharePercent), organizationId: org }, auditCtx(req), 'partner');
    });
    return reply.code(201).send(row);
  });

  app.put('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = partnerInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Partner>(tx, partners, id, org, 'Partner');
      await checkShares(tx, org, input.sharePercent, input.isActive, id);
      return updateAudited(tx, partners, before, { ...input, sharePercent: String(input.sharePercent) }, auditCtx(req), 'partner');
    });
  });

  app.delete('/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<Partner>(tx, partners, id, org, 'Partner');
      const [used] = await tx.execute<{ n: string }>(sql`
        select (select count(*) from partner_contributions where partner_id = ${id} and deleted_at is null)
             + (select count(*) from distribution_allocations where partner_id = ${id}) as n`);
      if (Number(used!.n) > 0) throw conflict('This partner has contributions or distributions. Mark them inactive instead.');
      await softDeleteAudited(tx, partners, before, auditCtx(req), 'partner');
    });
    return { ok: true };
  });

  // ---- Contributions (capital in; not revenue) --------------------------------------------
  const buildContribution = async (tx: DbOrTx, org: string, body: unknown) => {
    const input = contributionInputSchema.parse(body);
    await assertInOrg(tx, partners, input.partnerId, org, 'partnerId');
    await assertAsset(tx, org, input.currency);
    const acc = await assertInOrg<Account>(tx, financialAccounts, input.accountId, org, 'accountId');
    if (acc && acc.currency !== input.currency) throw badRequest(`The account is in ${acc.currency}`, { accountId: ['Currency does not match'] });
    const fxRate = await resolveFxRate(tx, org, input.currency, input.occurredOn, input.fxRate);
    return { ...input, fxRate, accountId: input.accountId ?? null, notes: input.notes ?? null, amountUsd: new Decimal(input.amount).times(fxRate).toFixed(4) };
  };

  app.post('/contributions', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => insertAudited(tx, partnerContributions, {
      ...(await buildContribution(tx, org, req.body)), organizationId: org, source: 'manual', createdBy: req.auth!.userId,
    }, auditCtx(req), 'partner_contribution'));
    return reply.code(201).send(row);
  });

  app.put('/contributions/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Contribution>(tx, partnerContributions, id, org, 'Contribution');
      return updateAudited(tx, partnerContributions, before, await buildContribution(tx, org, req.body), auditCtx(req), 'partner_contribution');
    });
  });

  app.delete('/contributions/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const before = await getOr404<Contribution>(tx, partnerContributions, id, org, 'Contribution');
      await softDeleteAudited(tx, partnerContributions, before, auditCtx(req), 'partner_contribution');
    });
    return { ok: true };
  });

  // ---- Distributions -----------------------------------------------------------------------
  /** Calculation preview: no record is written. */
  app.get('/distributions/preview', async (req) => {
    const q = z.object({
      periodStart: isoDate, periodEnd: isoDate, retainedPercent: z.coerce.number().min(0).max(100).default(0),
      /** Optional share overrides as `partnerId:percent,partnerId:percent`. */
      shares: z.string().optional(),
    }).parse(req.query);
    const shares = q.shares?.split(',').filter(Boolean).map((x) => { const [partnerId, pct] = x.split(':'); return { partnerId, sharePercent: Number(pct) }; });
    return calculate(db, req.auth!.organizationId, distributionInputSchema.parse({ ...q, shares }));
  });

  app.post('/distributions', write, async (req, reply) => {
    const input = distributionInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    const row = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'distributions:' + org}))`);
      await assertNoOverlap(tx, org, input.periodStart, input.periodEnd);
      const calc = await calculate(tx, org, input);
      const d = await insertAudited<Distribution>(tx, distributions, {
        organizationId: org, periodStart: input.periodStart, periodEnd: input.periodEnd, netProfitUsd: calc.netProfit,
        retainedPercent: String(input.retainedPercent), retainedUsd: calc.retained, distributableUsd: calc.distributable,
        calculation: calc, status: 'draft', notes: input.notes ?? null, createdBy: req.auth!.userId,
      }, ctx, 'distribution');
      await tx.insert(distributionAllocations).values(calc.allocations.map((a) => ({
        organizationId: org, distributionId: d.id, partnerId: a.partnerId, sharePercent: a.sharePercent, amountUsd: a.amount,
      })));
      return d;
    });
    return reply.code(201).send(row);
  });

  /** Edit a draft (period, retention, shares). The calculation is redone from current data. */
  app.put('/distributions/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = distributionInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const d = await getOr404<Distribution>(tx, distributions, id, org, 'Distribution');
      if (d.status !== 'draft') throw conflict('Only a draft can be edited');
      await assertNoOverlap(tx, org, input.periodStart, input.periodEnd, id);
      return writeCalculation(tx, org, d, await calculate(tx, org, input), input, auditCtx(req));
    });
  });

  /** Approve: recalculates from current data one last time and freezes the snapshot. */
  app.post('/distributions/:id/approve', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const d = await getOr404<Distribution>(tx, distributions, id, org, 'Distribution');
      if (d.status !== 'draft') throw conflict(`This distribution is ${d.status}`);
      const input = inputFrom(d);
      const calc = await calculate(tx, org, input);
      if (calc.nothingToDistribute) throw conflict('There is no profit to distribute for this period.');
      const fresh = await writeCalculation(tx, org, d, calc, input, ctx);
      return updateAudited(tx, distributions, fresh, { status: 'approved' }, ctx, 'distribution');
    });
  });

  /** Record that partners were paid (outside the app). Only then does it reduce the chosen account's balance. */
  app.post('/distributions/:id/pay', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = distributionPaySchema.parse(req.body);
    const org = req.auth!.organizationId;
    const ctx = auditCtx(req);
    return db.transaction(async (tx) => {
      const d = await getOr404<Distribution>(tx, distributions, id, org, 'Distribution');
      if (d.status !== 'approved') throw conflict('Approve the distribution before marking it paid');
      const acc = await assertInOrg<Account>(tx, financialAccounts, input.accountId, org, 'accountId');
      if (acc && acc.currency !== 'USD') throw badRequest('Distributions are in USD: choose a USD account (or none)', { accountId: ['Must be a USD account'] });
      const before = await tx.select().from(distributionAllocations).where(eq(distributionAllocations.distributionId, id));
      await tx.update(distributionAllocations).set({ paidOn: input.paidOn, accountId: input.accountId ?? null }).where(eq(distributionAllocations.distributionId, id));
      await writeAudit(tx, ctx, { action: 'update', entityType: 'distribution_allocations', entityId: id, before: { allocations: before }, after: { paidOn: input.paidOn, accountId: input.accountId ?? null } });
      return updateAudited(tx, distributions, d, { status: 'paid', paidOn: input.paidOn }, ctx, 'distribution');
    });
  });

  /** Cancel (also undoes a paid one recorded by mistake — balances are restored). The record stays. */
  app.post('/distributions/:id/cancel', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const d = await getOr404<Distribution>(tx, distributions, id, org, 'Distribution');
      if (d.status === 'cancelled') throw conflict('Already cancelled');
      return updateAudited(tx, distributions, d, { status: 'cancelled' }, auditCtx(req), 'distribution');
    });
  });

  app.delete('/distributions/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    await db.transaction(async (tx) => {
      const d = await getOr404<Distribution>(tx, distributions, id, org, 'Distribution');
      if (!['draft', 'cancelled'].includes(d.status)) throw conflict('Cancel it first: approved and paid distributions stay on record');
      await softDeleteAudited(tx, distributions, d, auditCtx(req), 'distribution');
    });
    return { ok: true };
  });
}
