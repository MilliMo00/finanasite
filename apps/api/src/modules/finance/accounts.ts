import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, or, sql, count } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { accountInputSchema, listQuerySchema, transferInputSchema } from '@metra/shared';
import { Decimal } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import { expenses, financialAccounts, partnerContributions, payments, transfers } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { assertAsset, assertInOrg, getOr404 } from '../../lib/scope';
import { resolveFxRate } from '../../lib/fx';
import { conflict } from '../../lib/errors';
import { accountBalances, accountFlowsSql } from './ledger';
import { OPENROUTER, reconcileOpenRouter } from '../../integrations/metra-ai/aiCost';

const idParam = z.object({ id: z.string().uuid() });
type Account = typeof financialAccounts.$inferSelect;

/** Transfers between own accounts: never income or expense. Values in each account's own currency. */
export async function buildTransfer(tx: Tx, org: string, body: unknown) {
  const input = transferInputSchema.parse(body);
  const from = (await assertInOrg<Account>(tx, financialAccounts, input.fromAccountId, org, 'fromAccountId'))!;
  const to = (await assertInOrg<Account>(tx, financialAccounts, input.toAccountId, org, 'toAccountId'))!;
  const amountReceived = input.amountReceived ?? input.amountSent;
  const fxRate = await resolveFxRate(tx, org, from.currency, input.occurredOn, null, 'amountSent');
  return {
    occurredOn: input.occurredOn,
    fromAccountId: from.id,
    toAccountId: to.id,
    amountSent: input.amountSent,
    currencySent: from.currency,
    amountReceived: from.currency === to.currency && !input.amountReceived ? input.amountSent : amountReceived,
    currencyReceived: to.currency,
    fxRate,
    amountUsd: new Decimal(input.amountSent).times(fxRate).toFixed(4),
    notes: input.notes ?? null,
  };
}


/** Create a transfer with its audit entry (inside the caller's transaction). */
export async function createTransfer(tx: Tx, org: string, body: unknown, req: FastifyRequest) {
  const values = await buildTransfer(tx, org, body);
  // A TriBit withdrawal arrives by itself through the integration: entering it by hand too counts it twice.
  const [imported] = await tx.select({ id: transfers.id }).from(transfers)
    .where(and(eq(transfers.organizationId, org), eq(transfers.source, 'tribit_api'), isNull(transfers.deletedAt),
      eq(transfers.fromAccountId, values.fromAccountId), eq(transfers.amountSent, values.amountSent),
      sql`abs(${transfers.occurredOn} - ${values.occurredOn}::date) <= 2`)).limit(1);
  if (imported) throw conflict('This TriBit withdrawal is already recorded by the integration. Entering it by hand would count it twice.');
  return insertAudited(tx, transfers, { ...values, organizationId: org, createdBy: req.auth!.userId }, auditCtx(req), 'transfer');
}

export default async function accountRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const write = { preHandler: app.requireRole(...WRITE_ROLES) };

  app.get('/accounts', async (req) => accountBalances(db, req.auth!.organizationId));

  app.post('/accounts', write, async (req, reply) => {
    const input = accountInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    const row = await db.transaction(async (tx) => {
      await assertAsset(tx, org, input.currency);
      return insertAudited(tx, financialAccounts, { ...input, organizationId: org }, auditCtx(req), 'financial_account');
    });
    return reply.code(201).send(row);
  });

  app.put('/accounts/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = accountInputSchema.parse(req.body);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<Account>(tx, financialAccounts, id, org, 'Account');
      if (input.currency !== before.currency && (await accountUsage(tx, id)) > 0) {
        throw conflict('The currency of an account with transactions cannot be changed');
      }
      await assertAsset(tx, org, input.currency);
      return updateAudited(tx, financialAccounts, before, input, auditCtx(req), 'financial_account');
    });
  });

  /**
   * "This account has X now": the balance is set to X as of today. Stored as the opening balance
   * dated today (X − anything already recorded today or later), so later movements keep counting.
   * Earlier records stay as they are. OpenRouter keeps its own rule (from the start of the month).
   */
  app.post('/accounts/:id/reconcile', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const { balance } = z.object({ balance: z.string().trim().regex(/^-?\d+(\.\d+)?$/, 'Enter a number') }).parse(req.body);
    const org = req.auth!.organizationId;
    const today = new Date().toISOString().slice(0, 10);
    await db.transaction(async (tx) => {
      const before = await getOr404<Account>(tx, financialAccounts, id, org, 'Account');
      if (before.institution === OPENROUTER) return reconcileOpenRouter(tx, org, balance, auditCtx(req), today);
      const [r] = await tx.execute<{ amt: string }>(sql`
        with flows as (${accountFlowsSql(org)})
        select coalesce(sum(amt), 0)::text as amt from flows where account_id = ${id} and occurred_on >= ${today}`);
      const opening = new Decimal(balance).minus(r!.amt);
      return updateAudited(tx, financialAccounts, before, { openingBalance: opening.toFixed(), openingBalanceDate: today }, auditCtx(req), 'financial_account');
    });
    return (await accountBalances(db, org)).find((a) => a.id === id);
  });

  app.delete('/accounts/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<Account>(tx, financialAccounts, id, req.auth!.organizationId, 'Account');
      if ((await accountUsage(tx, id)) > 0) throw conflict('This account has transactions. Mark it inactive instead.');
      await softDeleteAudited(tx, financialAccounts, before, auditCtx(req), 'financial_account');
    });
    return { ok: true };
  });

  // ---- Transfers ---------------------------------------------------------
  const fromAcc = alias(financialAccounts, 'from_acc');
  const toAcc = alias(financialAccounts, 'to_acc');

  app.get('/transfers', async (req) => {
    const q = listQuerySchema.parse(req.query);
    const conds = [eq(transfers.organizationId, req.auth!.organizationId), isNull(transfers.deletedAt)];
    if (q.from) conds.push(sql`${transfers.occurredOn} >= ${q.from}`);
    if (q.to) conds.push(sql`${transfers.occurredOn} <= ${q.to}`);
    if (q.accountId) conds.push(or(eq(transfers.fromAccountId, q.accountId), eq(transfers.toAccountId, q.accountId))!);
    return db
      .select({ transfer: transfers, fromAccountName: fromAcc.name, toAccountName: toAcc.name })
      .from(transfers)
      .innerJoin(fromAcc, eq(fromAcc.id, transfers.fromAccountId))
      .innerJoin(toAcc, eq(toAcc.id, transfers.toAccountId))
      .where(and(...conds))
      .orderBy(desc(transfers.occurredOn), desc(transfers.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
      .then((rows) => rows.map((r) => ({ ...r.transfer, fromAccountName: r.fromAccountName, toAccountName: r.toAccountName })));
  });

  app.post('/transfers', write, async (req, reply) => {
    const org = req.auth!.organizationId;
    const row = await db.transaction((tx) => createTransfer(tx, org, req.body, req));
    return reply.code(201).send(row);
  });

  app.put('/transfers/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    const org = req.auth!.organizationId;
    return db.transaction(async (tx) => {
      const before = await getOr404<typeof transfers.$inferSelect>(tx, transfers, id, org, 'Transfer');
      return updateAudited(tx, transfers, before, await buildTransfer(tx, org, req.body), auditCtx(req), 'transfer');
    });
  });

  app.delete('/transfers/:id', write, async (req) => {
    const { id } = idParam.parse(req.params);
    await db.transaction(async (tx) => {
      const before = await getOr404<typeof transfers.$inferSelect>(tx, transfers, id, req.auth!.organizationId, 'Transfer');
      await softDeleteAudited(tx, transfers, before, auditCtx(req), 'transfer');
    });
    return { ok: true };
  });
}

async function accountUsage(tx: Parameters<Parameters<Db['transaction']>[0]>[0], id: string) {
  const counts = await Promise.all([
    tx.select({ n: count() }).from(payments).where(and(eq(payments.accountId, id), isNull(payments.deletedAt))),
    tx.select({ n: count() }).from(expenses).where(and(eq(expenses.accountId, id), isNull(expenses.deletedAt))),
    tx.select({ n: count() }).from(transfers).where(and(or(eq(transfers.fromAccountId, id), eq(transfers.toAccountId, id)), isNull(transfers.deletedAt))),
    tx.select({ n: count() }).from(partnerContributions).where(and(eq(partnerContributions.accountId, id), isNull(partnerContributions.deletedAt))),
  ]);
  return counts.reduce((s, [r]) => s + r!.n, 0);
}
