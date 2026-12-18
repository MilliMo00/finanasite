import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import type { Config } from '../../config';
import { integrations, integrationSyncRuns, metraAiUsageDaily, metraSignupsDaily, metraSpendDaily, metraTopups, metraTrafficDaily } from '../../db/schema';
import { writeAudit } from '../../lib/audit';
import { open } from '../../lib/secretbox';
import { fetchExport, MAX_WINDOW_DAYS, MetraError, type MetraExport } from './client';
import { syncAiUsageExpenses } from './aiCost';

export interface MetraSettings { baseUrl: string; syncFrom: string }
export interface MetraCredentials { token: string }
type Integration = typeof integrations.$inferSelect;

export const metraSettingsOf = (row: Integration) => row.config as unknown as MetraSettings;

const DAY = 86_400_000;
/** Re-read this many days before the last sync: today's numbers keep growing until midnight. */
const OVERLAP_DAYS = 3;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));

export interface MetraStats { windows: number; topups: number; spendRows: number; aiRows: number; signupRows: number; trafficRows: number; full?: number; crmMissingDays: number; aiExpensesCreated?: number; aiExpensesUpdated?: number }

/**
 * Store one export window. Top-ups are upserted by METRA id; daily rows of the window are
 * replaced (a day's totals change until it ends). CRM rows are kept when the CRM didn't answer.
 * One audit entry per window — the rows are a mirror of METRA's data, not edits made here.
 */
async function storeWindow(db: Db, org: string, data: MetraExport, stats: MetraStats) {
  await db.transaction(async (tx) => {
    for (const t of data.topups) {
      await tx.insert(metraTopups).values({
        organizationId: org, externalId: t.id, metraUserId: t.user_id, email: t.email, amountUsd: t.amount_usd,
        occurredAt: new Date(t.created_at.endsWith('Z') || /[+-]\d\d:\d\d$/.test(t.created_at) ? t.created_at : `${t.created_at}Z`),
        invoiceId: t.invoice_id, orderId: t.order_id,
      }).onConflictDoUpdate({
        target: [metraTopups.organizationId, metraTopups.externalId],
        set: { email: t.email, amountUsd: t.amount_usd, invoiceId: t.invoice_id, orderId: t.order_id, updatedAt: new Date() },
      });
    }
    const inWindow = <T extends { day: any; organizationId: any }>(tbl: T) =>
      and(eq(tbl.organizationId, org), gte(tbl.day, data.from), lt(tbl.day, data.to));
    await tx.delete(metraSpendDaily).where(inWindow(metraSpendDaily));
    if (data.spend_daily.length) {
      await tx.insert(metraSpendDaily).values(data.spend_daily.map((s) => ({
        organizationId: org, day: s.date, kind: s.kind, amountUsd: s.coins, transactions: s.transactions, users: s.users,
      })));
    }
    const surfaces = data.crm_available ? ['posts', 'crm'] : ['posts'];
    await tx.delete(metraAiUsageDaily).where(and(inWindow(metraAiUsageDaily), inArray(metraAiUsageDaily.surface, surfaces)));
    const ai = [
      ...data.post_ai_daily.map((r) => ({
        organizationId: org, day: r.date, surface: 'posts', provider: r.provider, model: r.model, requestType: r.request_type,
        calls: r.calls, tokens: r.tokens, costUsd: r.cost_usd,
      })),
      ...(data.crm_available ? data.crm_ai_daily.map((r) => ({
        organizationId: org, day: r.date, surface: 'crm', provider: '', model: r.model, requestType: '',
        calls: r.calls, tokens: null, costUsd: r.cost_usd,
      })) : []),
    ];
    if (ai.length) await tx.insert(metraAiUsageDaily).values(ai);
    // Sections a METRA before 17-Dec-2026 doesn't send: leave what we have.
    if (Array.isArray(data.signups_daily)) {
      await tx.delete(metraSignupsDaily).where(inWindow(metraSignupsDaily));
      if (data.signups_daily.length) {
        await tx.insert(metraSignupsDaily).values(data.signups_daily.map((r) => ({
          organizationId: org, day: r.date, signups: r.signups, deposited: r.deposited,
          activeDeposited: r.active_deposited, activeWithoutDeposit: r.active_without_deposit,
        })));
      }
      stats.signupRows += data.signups_daily.length;
    }
    if (Array.isArray(data.traffic_daily)) {
      await tx.delete(metraTrafficDaily).where(inWindow(metraTrafficDaily));
      if (data.traffic_daily.length) {
        await tx.insert(metraTrafficDaily).values(data.traffic_daily.map((r) => ({
          organizationId: org, day: r.date, clicks: r.clicks, subscriptions: r.subscriptions, unsubscribes: r.unsubscribes,
          botStarts: r.bot_starts, registrations: r.registrations, firstDeposits: r.first_deposits, redeposits: r.redeposits,
          fdRevenueUsd: r.fd_revenue_usd, rdRevenueUsd: r.rd_revenue_usd,
        })));
      }
      stats.trafficRows += data.traffic_daily.length;
    }
    await writeAudit(tx, { organizationId: org, userId: null, ip: null }, {
      action: 'import', entityType: 'metra_ai_export', entityId: `${data.from}..${data.to}`,
      metadata: { topups: data.topups.length, spendRows: data.spend_daily.length, aiRows: ai.length, signupRows: data.signups_daily?.length ?? null, trafficRows: data.traffic_daily?.length ?? null, crmAvailable: data.crm_available },
    });
    stats.topups += data.topups.length;
    stats.spendRows += data.spend_daily.length;
    stats.aiRows += ai.length;
    if (!data.crm_available) stats.crmMissingDays += Math.round((Date.parse(data.to) - Date.parse(data.from)) / DAY);
  });
}

const running = new Set<string>();
/** When each integration last re-read its whole history (in memory: a restart re-reads once). */
const lastFull = new Map<string, number>();
const FULL_EVERY_MS = 20 * 3_600_000;

/**
 * Pull METRA data from the last sync (or the start date) to today. Safe to call repeatedly.
 * `full` re-reads everything from the start date: sign-up rows ("topped up", "still active")
 * change for old days too, so the scheduler does this about once a day.
 */
export async function runMetraSync(db: Db, config: Config, integrationId: string, now = new Date(), opts: { full?: boolean } = {}) {
  if (running.has(integrationId)) throw new MetraError('A synchronization is already running');
  running.add(integrationId);
  try {
    const [row] = await db.select().from(integrations).where(eq(integrations.id, integrationId)).limit(1);
    if (!row?.encryptedCredentials) throw new MetraError('METRA AI is not connected');
    const org = row.organizationId;
    const settings = metraSettingsOf(row);
    const { token } = open(config.INTEGRATIONS_SECRET, row.encryptedCredentials) as unknown as MetraCredentials;
    const [run] = await db.insert(integrationSyncRuns).values({ organizationId: org, integrationId }).returning();
    const stats: MetraStats = { windows: 0, topups: 0, spendRows: 0, aiRows: 0, signupRows: 0, trafficRows: 0, crmMissingDays: 0, full: opts.full ? 1 : 0 };
    try {
      const end = addDays(iso(now), 1);
      let from = row.lastSyncedAt && !opts.full ? addDays(iso(row.lastSyncedAt), -OVERLAP_DAYS) : settings.syncFrom;
      if (from < settings.syncFrom) from = settings.syncFrom;
      while (from < end) {
        const to = [addDays(from, MAX_WINDOW_DAYS), end].sort()[0]!;
        await storeWindow(db, org, await fetchExport(settings.baseUrl, token, from, to), stats);
        stats.windows++;
        from = to;
      }
      // AI provider cost → monthly AI expenses (so profit includes it everywhere).
      if (opts.full || !row.lastSyncedAt) lastFull.set(integrationId, now.getTime());
      const ai = await syncAiUsageExpenses(db, org);
      stats.aiExpensesCreated = ai.created;
      stats.aiExpensesUpdated = ai.updated;
      const warn = stats.crmMissingDays ? `CRM data unavailable for ${stats.crmMissingDays} day(s); kept the previous CRM numbers` : null;
      await db.update(integrationSyncRuns).set({ status: 'succeeded', finishedAt: new Date(), stats: { ...stats }, error: warn }).where(eq(integrationSyncRuns.id, run!.id));
      await db.update(integrations).set({
        status: 'connected', lastSyncedAt: now, lastError: warn, lastErrorAt: warn ? new Date() : null, updatedAt: new Date(),
      }).where(eq(integrations.id, integrationId));
      return stats;
    } catch (e) {
      const msg = (e as Error).message;
      await db.update(integrationSyncRuns).set({ status: 'failed', finishedAt: new Date(), stats: { ...stats }, error: msg }).where(eq(integrationSyncRuns.id, run!.id));
      await db.update(integrations).set({ status: 'sync_error', lastError: msg, lastErrorAt: new Date(), updatedAt: new Date() }).where(eq(integrations.id, integrationId));
      throw e;
    }
  } finally {
    running.delete(integrationId);
  }
}

/** Scheduled pull every 30 minutes for every connected METRA AI integration. */
export function startMetraScheduler(db: Db, config: Config, log: (msg: string) => void) {
  const tick = async () => {
    const rows = await db.select({ id: integrations.id }).from(integrations)
      .where(and(eq(integrations.provider, 'metra_ai'), sql`${integrations.encryptedCredentials} is not null`));
    for (const r of rows) {
      const full = Date.now() - (lastFull.get(r.id) ?? 0) > FULL_EVERY_MS;
      await runMetraSync(db, config, r.id, new Date(), { full }).catch((e) => log(`METRA AI sync failed: ${(e as Error).message}`));
    }
  };
  const first = setTimeout(() => void tick().catch(() => {}), 60_000);
  const every = setInterval(() => void tick().catch(() => {}), 30 * 60_000);
  return () => { clearTimeout(first); clearInterval(every); };
}
