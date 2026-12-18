import { createHash } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import type { Config } from '../../config';
import {
  assets, categories, cryptoTransactions, exchangeRates, expenses, financialAccounts, importedRecords, integrations, integrationSyncRuns, payments, transfers,
} from '../../db/schema';
import { Decimal } from '@metra/finance-engine';
import { insertAudited, softDeleteAudited, updateAudited } from '../../lib/audited';
import { buildExpense } from '../../modules/finance/expenses';
import { writeAudit, type AuditContext } from '../../lib/audit';
import { open } from '../../lib/secretbox';
import { buildCrypto, syncLinkedPayment } from '../../modules/finance/crypto';
import { invoiceInfo, listInvoices, PAGE_SIZE, TribitError, type TribitInvoice } from './client';
import { verifyHs256 } from './jwt';
import { assetOf, CREATES_RECORD, externalIdOf, kindOf, STATUS_MAP, toCryptoInput, WITHDRAWAL_DONE, tribitTime } from './map';
import { dec } from './client';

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
export type UpsertOutcome = 'created' | 'updated' | 'unchanged' | 'removed' | 'skipped_test' | 'skipped_unpaid' | 'skipped_deleted' | 'skipped_unknown';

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

/**
 * Accounts the integration keeps per asset, found by institution + type (so renaming is fine):
 *  - provider: "TriBit USDT" — the balance held at TriBit (payments in, withdrawals out)
 *  - wallet:   "Wallet for TriBit withdrawals USDT" — where withdrawals go
 */
async function ensureAccount(tx: Tx, org: string, asset: string, ctx: AuditContext, role: 'provider' | 'wallet' = 'provider') {
  const type = role === 'provider' ? 'payment_provider' : 'crypto_wallet';
  const [acc] = await tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.organizationId, org), eq(financialAccounts.institution, 'TriBit'), eq(financialAccounts.type, type), eq(financialAccounts.currency, asset), isNull(financialAccounts.deletedAt)))
    .limit(1);
  if (acc) return acc;
  return insertAudited<typeof financialAccounts.$inferSelect>(tx, financialAccounts, role === 'provider'
    ? { organizationId: org, name: `TriBit ${asset}`, type, currency: asset, institution: 'TriBit', notes: 'Created automatically by the TriBit integration: payments in, withdrawals out.' }
    : { organizationId: org, name: `Wallet for TriBit withdrawals ${asset}`, type, currency: asset, institution: 'TriBit', notes: 'Created automatically: TriBit withdrawals arrive here as transfers. Rename it or set an opening balance as needed.' },
  ctx, 'financial_account');
}

const registry = (tx: Tx, org: string, entityType: string, externalId: string) => tx.select().from(importedRecords)
  .where(and(eq(importedRecords.organizationId, org), eq(importedRecords.source, 'tribit_api'), eq(importedRecords.entityType, entityType), eq(importedRecords.externalId, externalId)))
  .limit(1).then((r) => r[0]);

async function register(tx: Tx, org: string, entityType: string, externalId: string, entityId: string, payloadHash: string) {
  await tx.insert(importedRecords)
    .values({ organizationId: org, source: 'tribit_api', entityType, externalId, entityId, payloadHash })
    .onConflictDoUpdate({ target: [importedRecords.organizationId, importedRecords.source, importedRecords.entityType, importedRecords.externalId], set: { payloadHash, entityId } });
}

const hashOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/**
 * Remove a withdrawal that an earlier version imported as income (crypto transaction + linked payment).
 * Soft delete, audited: the history shows the correction.
 */
async function removeMisimportedIncome(tx: Tx, org: string, externalId: string, ctx: AuditContext) {
  const [c] = await tx.select().from(cryptoTransactions)
    .where(and(eq(cryptoTransactions.organizationId, org), eq(cryptoTransactions.source, 'tribit_api'), eq(cryptoTransactions.externalId, externalId), isNull(cryptoTransactions.deletedAt)))
    .limit(1);
  if (!c) return false;
  if (c.paymentId) {
    const [p] = await tx.select().from(payments).where(and(eq(payments.id, c.paymentId), isNull(payments.deletedAt))).limit(1);
    if (p) await softDeleteAudited(tx, payments, p, ctx, 'payment');
  }
  await softDeleteAudited(tx, cryptoTransactions, c, ctx, ENTITY);
  return true;
}

/** Withdrawal ('dw'): a transfer TriBit → own wallet (not income, not expense) plus the fee as an expense. */
async function upsertWithdrawal(tx: Tx, org: string, inv: TribitInvoice, externalId: string, ctx: AuditContext): Promise<UpsertOutcome> {
  const corrected = await removeMisimportedIncome(tx, org, externalId, ctx);
  const [existing] = await tx.select().from(transfers)
    .where(and(eq(transfers.organizationId, org), eq(transfers.source, 'tribit_api'), eq(transfers.externalId, externalId)))
    .limit(1);
  if (existing?.deletedAt) return corrected ? 'removed' : 'skipped_deleted';

  const sent = new Decimal(dec(inv.amount_paid));
  const usd = new Decimal(dec(inv.amount_paid_usd));
  const at = tribitTime(inv.date_finished) ?? tribitTime(inv.created);
  if (!WITHDRAWAL_DONE.has(inv.status) || sent.lte(0) || usd.lte(0) || !at) {
    // Not done (or cancelled): nothing to record; drop a transfer recorded earlier.
    if (existing) {
      await softDeleteAudited(tx, transfers, existing, ctx, 'transfer');
      const [fee] = await tx.select().from(expenses).where(and(eq(expenses.organizationId, org), eq(expenses.source, 'tribit_api'), eq(expenses.externalId, `${externalId}:fee`), isNull(expenses.deletedAt))).limit(1);
      if (fee) await softDeleteAudited(tx, expenses, fee, ctx, 'expense');
      return 'removed';
    }
    return corrected ? 'removed' : 'skipped_unpaid';
  }

  const asset = assetOf(inv);
  await ensureAsset(tx, org, asset, inv.currency.name || asset, ctx);
  const from = await ensureAccount(tx, org, asset, ctx, 'provider');
  const to = await ensureAccount(tx, org, asset, ctx, 'wallet');
  let received = new Decimal(dec(inv.received));
  if (received.lte(0) || received.gt(sent)) received = sent;
  const rate = usd.div(sent).toDecimalPlaces(12);
  const occurredOn = at.slice(0, 10);
  const hashes = (inv.tx_list ?? []).filter((h) => typeof h === 'string' && h.trim());
  const values = {
    occurredOn, fromAccountId: existing?.fromAccountId ?? from.id, toAccountId: existing?.toAccountId ?? to.id,
    amountSent: sent.toFixed(), currencySent: asset, amountReceived: received.toFixed(), currencyReceived: asset,
    fxRate: rate.toFixed(), amountUsd: usd.toFixed(4),
    notes: [`TriBit withdrawal ${externalId}`, inv.currency.network?.code ? `network ${inv.currency.network.code}` : null, hashes.length ? `tx: ${hashes.join(', ')}` : null].filter(Boolean).join(' · '),
  };
  const payloadHash = hashOf(values);
  const reg = await registry(tx, org, 'transfer', externalId);
  let outcome: UpsertOutcome = corrected ? 'updated' : 'unchanged';
  // The same withdrawal entered by hand (same account and amount, within 2 days): take that row over
  // instead of adding a second one, so the move is counted once. Its destination account is kept.
  const [manual] = existing ? [] : await tx.select().from(transfers)
    .where(and(eq(transfers.organizationId, org), isNull(transfers.deletedAt), isNull(transfers.externalId), sql`${transfers.source} <> 'tribit_api'`,
      eq(transfers.fromAccountId, from.id), eq(transfers.amountSent, values.amountSent), eq(transfers.currencySent, asset),
      sql`abs(${transfers.occurredOn} - ${occurredOn}::date) <= 2`))
    .orderBy(transfers.createdAt).limit(1);
  if (manual) {
    const adopted = { ...values, toAccountId: manual.toAccountId };
    await updateAudited(tx, transfers, manual, { ...adopted, source: 'tribit_api', externalId }, ctx, 'transfer');
    await register(tx, org, 'transfer', externalId, manual.id, hashOf(adopted));
    outcome = 'updated';
  } else if (!existing) {
    const row = await insertAudited<typeof transfers.$inferSelect>(tx, transfers, { ...values, organizationId: org, source: 'tribit_api', externalId, createdBy: null }, ctx, 'transfer');
    await register(tx, org, 'transfer', externalId, row.id, payloadHash);
    outcome = corrected ? 'updated' : 'created';
  } else if (reg?.payloadHash !== payloadHash) {
    await updateAudited(tx, transfers, existing, values, ctx, 'transfer');
    await register(tx, org, 'transfer', externalId, existing.id, payloadHash);
    outcome = 'updated';
  }

  // Fee = what was taken from the TriBit balance but did not arrive. Balances are already right via the
  // transfer amounts, so the expense has no account: it only puts the cost into profit & loss.
  const feeAmount = sent.minus(received);
  const feeId = `${externalId}:fee`;
  const [feeRow] = await tx.select().from(expenses).where(and(eq(expenses.organizationId, org), eq(expenses.source, 'tribit_api'), eq(expenses.externalId, feeId))).limit(1);
  if (feeAmount.gt(0) && !feeRow?.deletedAt) {
    const [cat] = await tx.select().from(categories).where(and(eq(categories.organizationId, org), eq(categories.kind, 'expense'), isNull(categories.parentId), eq(sql`lower(${categories.name})`, 'administrative'))).limit(1);
    const [sub] = cat ? await tx.select().from(categories).where(and(eq(categories.parentId, cat.id), eq(sql`lower(${categories.name})`, 'banking fees'))).limit(1) : [];
    const feeValues = await buildExpense(tx, org, {
      occurredOn, description: `TriBit withdrawal fee (${externalId})`, amount: feeAmount.toFixed(), currency: asset, fxRate: rate.toFixed(),
      categoryId: feeRow?.categoryId ?? cat?.id ?? null, subcategoryId: feeRow?.subcategoryId ?? sub?.id ?? null,
      vendorName: 'TriBit', paymentMethod: 'crypto', status: 'paid',
    }, ctx);
    const feeHash = hashOf(feeValues);
    const feeReg = await registry(tx, org, 'expense', feeId);
    if (!feeRow) {
      const r = await insertAudited<typeof expenses.$inferSelect>(tx, expenses, { ...feeValues, organizationId: org, source: 'tribit_api', externalId: feeId, createdBy: null }, ctx, 'expense');
      await register(tx, org, 'expense', feeId, r.id, feeHash);
    } else if (feeReg?.payloadHash !== feeHash) {
      await updateAudited(tx, expenses, feeRow, feeValues, ctx, 'expense');
      await register(tx, org, 'expense', feeId, feeRow.id, feeHash);
      if (outcome === 'unchanged') outcome = 'updated';
    }
  }
  return outcome;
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
    const kind = kindOf(inv);
    if (kind === 'withdrawal') return upsertWithdrawal(tx, org, inv, externalId, ctx);
    if (kind === 'unknown') return 'skipped_unknown';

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

    const payloadHash = hashOf(input);
    const reg = await registry(tx, org, ENTITY, externalId);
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
    await register(tx, org, ENTITY, externalId, row.id, payloadHash);
    return existing ? 'updated' : 'created';
  });
}

export interface SyncStats { seen: number; created: number; updated: number; unchanged: number; removed: number; skipped: number; errors: number }
const emptyStats = (): SyncStats => ({ seen: 0, created: 0, updated: 0, unchanged: 0, removed: 0, skipped: 0, errors: 0 });

function tally(stats: SyncStats, outcome: UpsertOutcome) {
  stats.seen++;
  if (outcome === 'created') stats.created++;
  else if (outcome === 'updated') stats.updated++;
  else if (outcome === 'unchanged') stats.unchanged++;
  else if (outcome === 'removed') stats.removed++;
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
