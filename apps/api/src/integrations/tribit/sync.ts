import { createHash } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import type { Config } from '../../config';
import {
  assets, cryptoTransactions, exchangeRates, financialAccounts, importedRecords, integrations, integrationSyncRuns,
} from '../../db/schema';
import { insertAudited, updateAudited } from '../../lib/audited';
import { writeAudit, type AuditContext } from '../../lib/audit';
import { open } from '../../lib/secretbox';
import { buildCrypto, syncLinkedPayment } from '../../modules/finance/crypto';
import { invoiceInfo, listInvoices, PAGE_SIZE, TribitError, type TribitInvoice } from './client';
import { verifyHs256 } from './jwt';
import { assetOf, CREATES_RECORD, externalIdOf, STATUS_MAP, toCryptoInput } from './map';

export interface TribitSettings {
  /** Random id in the webhook URL that identifies this integration. */
  webhookId: string;
  /** First day to import (YYYY-MM-DD) on the first sync. */
  syncFrom: string;
  /** Import invoices created in TriBit test mode (not real money). */
  includeTest: boolean;
}
export interface TribitCredentials { apiKey: string; shopId: string; secretKey: string }
type Integration = typeof integrations.$inferSelect;
type CryptoTx = typeof cryptoTransactions.$inferSelect;
export type UpsertOutcome = 'created' | 'updated' | 'unchanged' | 'skipped_test' | 'skipped_unpaid' | 'skipped_deleted';

const ENTITY = 'crypto_transaction';
/** Re-read this many days before the last sync, to catch invoices paid after they were created. */
const OVERLAP_DAYS = 3;
const WINDOW_DAYS = 30;
const DAY = 86_400_000;

export const settingsOf = (row: Integration) => row.config as unknown as TribitSettings;

async function ensureAsset(tx: Tx, org: string, code: string, name: string, ctx: AuditContext) {
  const [a] = await tx.select().from(assets).where(and(eq(assets.organizationId, org), eq(sql`upper(${assets.code})`, code))).limit(1);
  if (a) return a;
  return insertAudited<typeof assets.$inferSelect>(tx, assets, { organizationId: org, code, name, kind: 'crypto', decimals: 8 }, ctx, 'asset');
}

/** One provider account per asset ("TriBit USDT") so TriBit balances show up in Finance. */
async function ensureAccount(tx: Tx, org: string, asset: string, ctx: AuditContext) {
  const name = `TriBit ${asset}`;
  const [acc] = await tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.organizationId, org), eq(financialAccounts.name, name), eq(financialAccounts.currency, asset), isNull(financialAccounts.deletedAt)))
    .limit(1);
  if (acc) return acc;
  return insertAudited<typeof financialAccounts.$inferSelect>(tx, financialAccounts, {
    organizationId: org, name, type: 'payment_provider', currency: asset, institution: 'TriBit',
    notes: 'Created automatically by the TriBit integration. Record withdrawals as transfers to keep the balance right.',
  }, ctx, 'financial_account');
}

/** Keep a USD rate for the asset on that day (used to value the TriBit account balance). */
async function ensureRate(tx: Tx, org: string, asset: string, rateDate: string, rate: string, ctx: AuditContext) {
  const [row] = await tx.insert(exchangeRates)
    .values({ organizationId: org, baseCode: asset, quoteCode: 'USD', rate, rateDate, source: 'tribit_api' })
    .onConflictDoNothing().returning();
  if (row) {
    await writeAudit(tx, ctx, { action: 'create', entityType: 'exchange_rate', entityId: row.id, after: row });
  }
}

/** Import or update one TriBit invoice. Idempotent: the same invoice never creates a second record. */
export async function upsertInvoice(db: Db, org: string, inv: TribitInvoice, settings: TribitSettings, ctx: AuditContext): Promise<UpsertOutcome> {
  const externalId = externalIdOf(inv.uuid);
  return db.transaction(async (tx) => {
    // Webhook and scheduled sync can see the same invoice at the same moment.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${org}:tribit:${externalId}`}))`);
    if (inv.test_mode && !settings.includeTest) return 'skipped_test';

    const [existing] = await tx.select().from(cryptoTransactions)
      .where(and(eq(cryptoTransactions.organizationId, org), eq(cryptoTransactions.source, 'tribit_api'), eq(cryptoTransactions.externalId, externalId)))
      .limit(1);
    if (existing?.deletedAt) return 'skipped_deleted';
    if (!existing && !CREATES_RECORD.has(inv.status)) return 'skipped_unpaid';

    const asset = assetOf(inv);
    await ensureAsset(tx, org, asset, inv.currency.name || asset, ctx);
    const account = await ensureAccount(tx, org, asset, ctx);

    let input = toCryptoInput(inv, account.id) as Record<string, unknown> | null;
    if (!input) {
      if (!existing) return 'skipped_unpaid';
      // Nothing paid any more (e.g. cancelled): keep the recorded values, change only the status.
      input = {
        transactionAt: existing.transactionAt.toISOString(), assetCode: existing.assetCode, network: existing.network,
        amountCrypto: existing.amountCrypto, exchangeRate: existing.exchangeRate, networkFeeCrypto: existing.networkFeeCrypto,
        providerFeeUsd: existing.providerFeeUsd, provider: existing.provider, walletAddress: existing.walletAddress, txHash: existing.txHash,
        accountId: existing.accountId, customerId: existing.customerId, productId: existing.productId,
        paymentStatus: STATUS_MAP[inv.status] ?? 'pending', settlementStatus: existing.settlementStatus, notes: existing.notes, recordAsIncome: true,
      };
    } else if (existing) {
      // Keep links the user added by hand.
      input.customerId = existing.customerId;
      input.productId = existing.productId;
    }

    const payloadHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const [reg] = await tx.select().from(importedRecords)
      .where(and(eq(importedRecords.organizationId, org), eq(importedRecords.source, 'tribit_api'), eq(importedRecords.entityType, ENTITY), eq(importedRecords.externalId, externalId)))
      .limit(1);
    if (existing && reg?.payloadHash === payloadHash) return 'unchanged';

    const { values, recordAsIncome } = await buildCrypto(tx, org, input);
    let row: CryptoTx;
    if (existing) {
      row = await updateAudited<CryptoTx>(tx, cryptoTransactions, existing, values, ctx, ENTITY);
    } else {
      row = await insertAudited<CryptoTx>(tx, cryptoTransactions, { ...values, organizationId: org, source: 'tribit_api', externalId, createdBy: null }, ctx, ENTITY);
    }
    await syncLinkedPayment(tx, org, row, values, recordAsIncome, ctx, null);
    if (values.paymentStatus === 'confirmed') {
      await ensureRate(tx, org, values.assetCode, values.transactionAt.toISOString().slice(0, 10), values.exchangeRate, ctx);
    }
    await tx.insert(importedRecords)
      .values({ organizationId: org, source: 'tribit_api', entityType: ENTITY, externalId, entityId: row.id, payloadHash })
      .onConflictDoUpdate({ target: [importedRecords.organizationId, importedRecords.source, importedRecords.entityType, importedRecords.externalId], set: { payloadHash, entityId: row.id } });
    return existing ? 'updated' : 'created';
  });
}

export interface SyncStats { seen: number; created: number; updated: number; unchanged: number; skipped: number; errors: number }
const emptyStats = (): SyncStats => ({ seen: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, errors: 0 });

function tally(stats: SyncStats, outcome: UpsertOutcome) {
  stats.seen++;
  if (outcome === 'created') stats.created++;
  else if (outcome === 'updated') stats.updated++;
  else if (outcome === 'unchanged') stats.unchanged++;
  else stats.skipped++;
}

async function processInvoices(db: Db, org: string, items: TribitInvoice[], settings: TribitSettings, ctx: AuditContext, stats: SyncStats, errors: string[]) {
  for (const inv of items) {
    try {
      tally(stats, await upsertInvoice(db, org, inv, settings, ctx));
    } catch (e) {
      stats.seen++;
      stats.errors++;
      if (errors.length < 20) errors.push(`${externalIdOf(String(inv?.uuid))}: ${(e as Error).message}`);
    }
  }
}

const running = new Set<string>();

/** Pull invoices from TriBit and import them. Safe to call repeatedly. */
export async function runTribitSync(db: Db, config: Config, integrationId: string, now = new Date()) {
  if (running.has(integrationId)) throw new TribitError('A synchronization is already running');
  running.add(integrationId);
  const [row] = await db.select().from(integrations).where(eq(integrations.id, integrationId)).limit(1);
  try {
    if (!row?.encryptedCredentials) throw new TribitError('TriBit is not connected');
    const org = row.organizationId;
    const settings = settingsOf(row);
    const creds = open(config.INTEGRATIONS_SECRET, row.encryptedCredentials) as unknown as TribitCredentials;
    const ctx: AuditContext = { organizationId: org, userId: null, ip: null };
    const [run] = await db.insert(integrationSyncRuns).values({ organizationId: org, integrationId }).returning();
    const stats = emptyStats();
    const errors: string[] = [];
    try {
      const from = row.lastSyncedAt ? new Date(row.lastSyncedAt.getTime() - OVERLAP_DAYS * DAY) : new Date(`${settings.syncFrom}T00:00:00Z`);
      for (let start = from; start <= now; start = new Date(start.getTime() + WINDOW_DAYS * DAY)) {
        const end = new Date(Math.min(start.getTime() + (WINDOW_DAYS - 1) * DAY, now.getTime()));
        for (let offset = 0; ; ) {
          const page = await listInvoices(creds.apiKey, start, end, offset);
          await processInvoices(db, org, page.items, settings, ctx, stats, errors);
          offset += page.items.length;
          if (page.items.length < PAGE_SIZE || (page.total && offset >= page.total)) break;
        }
      }
      await db.update(integrationSyncRuns).set({ status: 'succeeded', finishedAt: new Date(), stats: { ...stats }, error: errors.length ? errors.join('\n') : null }).where(eq(integrationSyncRuns.id, run!.id));
      await db.update(integrations).set({
        status: 'connected', lastSyncedAt: now,
        lastError: errors.length ? `${stats.errors} invoice(s) could not be imported: ${errors[0]}` : null,
        lastErrorAt: errors.length ? new Date() : null, updatedAt: new Date(),
      }).where(eq(integrations.id, integrationId));
      return { ...stats, errorMessages: errors };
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

/**
 * POSTBACK handler. The notification is only a trigger: after the signature check the invoice is
 * re-read from the TriBit API, so a forged or tampered body can't create records.
 */
export async function handleTribitPostback(db: Db, config: Config, webhookId: string, body: Record<string, unknown>) {
  const [row] = await db.select().from(integrations)
    .where(and(eq(integrations.provider, 'tribit'), sql`${integrations.config}->>'webhookId' = ${webhookId}`))
    .limit(1);
  if (!row?.encryptedCredentials) return { status: 404 as const, message: 'Unknown webhook' };
  const creds = open(config.INTEGRATIONS_SECRET, row.encryptedCredentials) as unknown as TribitCredentials;
  if (!verifyHs256(body.token, creds.secretKey)) return { status: 401 as const, message: 'Invalid token' };
  const invoiceId = typeof body.invoice_id === 'string' ? body.invoice_id.trim() : '';
  if (!/^[A-Za-z0-9-]{4,40}$/.test(invoiceId)) return { status: 400 as const, message: 'Missing invoice_id' };

  const items = await invoiceInfo(creds.apiKey, [externalIdOf(invoiceId)]);
  const stats = emptyStats();
  const errors: string[] = [];
  await processInvoices(db, row.organizationId, items, settingsOf(row), { organizationId: row.organizationId, userId: null, ip: null }, stats, errors);
  if (errors.length) {
    await db.update(integrations).set({ lastError: errors[0], lastErrorAt: new Date(), updatedAt: new Date() }).where(eq(integrations.id, row.id));
  }
  return { status: 200 as const, message: 'Postback received', stats };
}

/** Scheduled pull every 10 minutes for every connected TriBit integration. */
export function startTribitScheduler(db: Db, config: Config, log: (msg: string) => void) {
  const tick = async () => {
    const rows = await db.select({ id: integrations.id }).from(integrations)
      .where(and(eq(integrations.provider, 'tribit'), sql`${integrations.encryptedCredentials} is not null`));
    for (const r of rows) {
      await runTribitSync(db, config, r.id).catch((e) => log(`TriBit sync failed: ${(e as Error).message}`));
    }
  };
  const first = setTimeout(() => void tick().catch(() => {}), 30_000);
  const every = setInterval(() => void tick().catch(() => {}), 10 * 60_000);
  return () => { clearTimeout(first); clearInterval(every); };
}
