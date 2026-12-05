import { and, eq, isNull, sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { Db, DbOrTx, Tx } from '../../db/client';
import { categories, expenses, financialAccounts } from '../../db/schema';
import type { AuditContext } from '../../lib/audit';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { buildExpense } from '../../modules/finance/expenses';
import { accountBalances, accountFlowsSql } from '../../modules/finance/ledger';

/**
 * AI usage → expenses. METRA logs what every AI call cost at the provider. Every day per
 * provider that becomes one paid expense (category AI), updated while the day runs, so net
 * profit everywhere (Overview, P&L, Partners) includes the AI cost without manual entry.
 *
 * OpenRouter (the CRM's models) is a prepaid balance: it is a financial account. Top-ups are
 * transfers into it (not expenses — the cost is the usage), the usage expenses are paid from it,
 * so its balance is what is left at OpenRouter.
 */
export const OPENROUTER = 'OpenRouter';
/** CRM AI goes through OpenRouter (model ids like `openai/gpt-4o-mini`); posts use their providers directly. */
export function providerLabel(surface: string, provider: string): string {
  if (surface === 'crm') return OPENROUTER;
  const p = provider.trim().toLowerCase();
  return ({ xai: 'xAI', gemini: 'Google Gemini', perplexity: 'Perplexity', openrouter: OPENROUTER, openai: 'OpenAI', anthropic: 'Anthropic' } as Record<string, string>)[p]
    ?? (provider.trim() || 'Other AI');
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const aiExternalId = (label: string, day: string) => `ai-usage:${slug(label)}:${day}`;

/** The OpenRouter balance account (created on first use). */
export async function openRouterAccount(tx: DbOrTx, org: string, ctx: AuditContext | null) {
  const [row] = await tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.organizationId, org), eq(financialAccounts.institution, OPENROUTER), isNull(financialAccounts.deletedAt)))
    .limit(1);
  if (row || !ctx) return row ?? null;
  return insertAudited<typeof financialAccounts.$inferSelect>(tx, financialAccounts, {
    organizationId: org, name: OPENROUTER, type: 'payment_provider', currency: 'USD', institution: OPENROUTER, openingBalance: '0',
    notes: 'Prepaid AI balance. Top-ups: transfers into this account. AI usage from METRA is deducted as a daily expense.',
  }, ctx, 'financial_account');
}

/** AI usage subcategory by provider: OpenRouter / Google Cloud (Gemini) / other AI (xAI, Perplexity…). Falls back to "AI APIs". */
const AI_SUB: Record<string, string> = { [OPENROUTER.toLowerCase()]: 'openrouter', 'google gemini': 'google cloud' };
async function aiCategory(tx: Tx, org: string) {
  const [cat] = await tx.select().from(categories).where(and(eq(categories.organizationId, org), eq(categories.kind, 'expense'),
    isNull(categories.parentId), eq(sql`lower(${categories.name})`, 'ai'))).limit(1);
  const subs = cat ? await tx.select().from(categories).where(eq(categories.parentId, cat.id)) : [];
  const find = (name: string) => subs.find((x) => x.name.toLowerCase() === name)?.id ?? null;
  return (label: string) => ({ categoryId: cat?.id ?? null, subcategoryId: find(AI_SUB[label.toLowerCase()] ?? 'ai apis') ?? find('ai apis') });
}

/**
 * Bring the daily AI usage expenses in line with METRA's log. Idempotent. An expense the user
 * deleted is not recreated; fields the user changed (category, notes…) are kept — only the
 * amount and date follow the usage.
 */
export async function syncAiUsageExpenses(db: Db, org: string) {
  const ctx: AuditContext = { organizationId: org, userId: null, ip: null };
  const usage = await db.execute<{ m: string; surface: string; provider: string; cost: string; last: string }>(sql`
    select day::text as m, surface, provider, sum(cost_usd)::text as cost, max(day)::text as last
      from metra_ai_usage_daily where organization_id = ${org} group by 1, 2, 3`);
  const wanted = new Map<string, { label: string; month: string; cost: Decimal; last: string }>();
  for (const u of usage) {
    const label = providerLabel(u.surface, u.provider);
    const id = aiExternalId(label, u.m);
    const w = wanted.get(id) ?? { label, month: u.m, cost: new Decimal(0), last: u.last };
    w.cost = w.cost.plus(u.cost);
    if (u.last > w.last) w.last = u.last;
    wanted.set(id, w);
  }
  const stats = { created: 0, updated: 0, retired: 0 };
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai-usage:${org}`}))`);
    const cat = await aiCategory(tx, org);
    const openRouter = [...wanted.values()].some((w) => w.label === OPENROUTER) ? await openRouterAccount(tx, org, ctx) : null;
    // Earlier versions kept one expense per provider and month (dated the last day): replaced by daily ones.
    const monthly = await tx.select().from(expenses).where(and(eq(expenses.organizationId, org), eq(expenses.source, 'metra_ai_api'),
      isNull(expenses.deletedAt), sql`${expenses.externalId} ~ '^ai-usage:[^:]+:[0-9]{4}-[0-9]{2}$'`));
    for (const row of monthly) { await softDeleteAudited(tx, expenses, row, ctx, 'expense'); stats.retired++; }
    for (const [externalId, w] of wanted) {
      const amount = w.cost.toDecimalPlaces(2);
      const [existing] = await tx.select().from(expenses)
        .where(and(eq(expenses.organizationId, org), eq(expenses.source, 'metra_ai_api'), eq(expenses.externalId, externalId))).limit(1);
      if (existing?.deletedAt) continue;
      if (!existing) {
        if (amount.lte(0)) continue;
        const values = await buildExpense(tx, org, {
          occurredOn: w.last, description: `AI usage — ${w.label}`, amount: amount.toFixed(2), currency: 'USD', fxRate: '1',
          ...cat(w.label), vendorName: w.label, status: 'paid', accountId: w.label === OPENROUTER ? openRouter?.id ?? null : null,
          notes: 'Calculated from METRA AI usage (provider cost) for this day. Updated automatically while the day runs.',
        }, ctx);
        await insertAudited(tx, expenses, { ...values, organizationId: org, source: 'metra_ai_api', externalId, createdBy: null }, ctx, 'expense');
        stats.created++;
      } else {
        const want = cat(w.label);
        // Expenses still in the generic AI subcategory move to the provider's one (OpenRouter, Google Cloud) once it exists.
        const resub = existing.categoryId === want.categoryId && want.subcategoryId && existing.subcategoryId !== want.subcategoryId
          && (existing.subcategoryId === null || existing.subcategoryId === cat('').subcategoryId);
        const changed = amount.gt(0) && (!new Decimal(existing.amount).eq(amount) || existing.occurredOn !== w.last);
        if (changed || resub) {
          await updateAudited(tx, expenses, existing, {
            ...(changed ? { amount: amount.toFixed(2), amountUsd: amount.times(existing.fxRate).toFixed(4), occurredOn: w.last } : {}),
            ...(resub ? { subcategoryId: want.subcategoryId } : {}),
          }, ctx, 'expense');
          stats.updated++;
        }
      }
    }
  });
  return stats;
}

const monthStart = (today: string) => `${today.slice(0, 7)}-01`;
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** OpenRouter balance, burn rate and what the markup earned. */
export async function openRouterSummary(db: Db, org: string, today = new Date().toISOString().slice(0, 10)) {
  const account = await openRouterAccount(db, org, null);
  const balance = account ? (await accountBalances(db, org)).find((a) => a.id === account.id) ?? null : null;
  const weekFrom = addDays(today, -7);
  const [burn] = await db.execute<{ cost: string; days: number }>(sql`
    select coalesce(sum(cost_usd), 0)::text as cost, count(distinct day)::int as days
      from metra_ai_usage_daily where organization_id = ${org} and surface = 'crm' and day >= ${weekFrom} and day < ${today}`);
  const avgDaily = burn!.days ? new Decimal(burn!.cost).div(7) : null;
  const month = async (from: string, to: string) => {
    const [r] = await db.execute<{ paid: string; cost: string }>(sql`
      select (select coalesce(sum(amount_usd), 0) from metra_spend_daily where organization_id = ${org} and kind = 'crm_ai_daily' and day between ${from} and ${to})::text as paid,
             (select coalesce(sum(cost_usd), 0) from metra_ai_usage_daily where organization_id = ${org} and surface = 'crm' and day between ${from} and ${to})::text as cost`);
    const paid = new Decimal(r!.paid), cost = new Decimal(r!.cost);
    return { customersPaid: paid.toFixed(2), cost: cost.toFixed(2), earned: paid.minus(cost).toFixed(2), markup: cost.gt(0) && paid.gt(0) ? paid.div(cost).toFixed(2) : null };
  };
  const prevEnd = addDays(monthStart(today), -1);
  const topups = account ? await db.execute<{ id: string; occurred_on: string; amount: string; from_name: string | null }>(sql`
    select t.id, t.occurred_on::text, t.amount_received::text as amount, a.name as from_name
      from transfers t left join financial_accounts a on a.id = t.from_account_id
     where t.organization_id = ${org} and t.deleted_at is null and t.to_account_id = ${account.id}
     order by t.occurred_on desc, t.created_at desc limit 10`) : [];
  const bal = balance ? new Decimal(balance.balance) : null;
  return {
    account: account && balance ? {
      id: account.id, name: account.name, balance: bal!.toFixed(2),
      reconciledOn: account.openingBalanceDate, reconciled: account.openingBalanceDate !== null,
    } : null,
    avgDailyCost: avgDaily ? avgDaily.toFixed(2) : null,
    daysLeft: bal && avgDaily && avgDaily.gt(0) ? Math.max(0, Math.floor(bal.div(avgDaily).toNumber())) : null,
    thisMonth: await month(monthStart(today), today),
    lastMonth: await month(monthStart(prevEnd), prevEnd),
    allTime: await month('2000-01-01', today),
    topups: topups.map((t) => ({ id: t.id, occurredOn: t.occurred_on, amount: new Decimal(t.amount).toFixed(2), from: t.from_name })),
  };
}

/**
 * "OpenRouter shows X now": store the balance at the start of this month that leads to X today
 * (X − this month's movements), so this month's usage and top-ups keep counting from there.
 */
export async function reconcileOpenRouter(tx: Tx, org: string, balanceNow: string, ctx: AuditContext, today = new Date().toISOString().slice(0, 10)) {
  const account = await openRouterAccount(tx, org, ctx);
  const from = monthStart(today);
  const [m] = await tx.execute<{ amt: string }>(sql`
    with flows as (${accountFlowsSql(org)})
    select coalesce(sum(amt), 0)::text as amt from flows where account_id = ${account!.id} and occurred_on >= ${from}`);
  const opening = new Decimal(balanceNow).minus(m!.amt);
  await updateAudited(tx, financialAccounts, account!, { openingBalance: opening.toFixed(), openingBalanceDate: from }, ctx, 'financial_account');
  return account!.id;
}
