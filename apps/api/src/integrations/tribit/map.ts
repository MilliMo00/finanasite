import { Decimal } from '@metra/finance-engine';
import { dec, type TribitInvoice } from './client';

/** TriBit invoice status → crypto payment status. Statuses from the docs: created, paid, partial, overpaid, canceled. */
export const STATUS_MAP: Record<string, 'pending' | 'confirming' | 'confirmed' | 'expired'> = {
  created: 'pending',
  partial: 'confirming',
  paid: 'confirmed',
  overpaid: 'confirmed',
  canceled: 'expired',
  cancelled: 'expired',
};
/** Only invoices where money arrived create new records; others only update existing ones. */
export const CREATES_RECORD = new Set(['paid', 'overpaid', 'partial']);

/** "2026-01-01 19:27:37.258735" (UTC+0 per docs) → ISO datetime with offset. */
export function tribitTime(s: string | null | undefined): string | null {
  const m = s && /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(s);
  return m ? `${m[1]}T${m[2]}Z` : null;
}

/** "USDT_TRC20" → "USDT", "ETH_ARB" → "ETH", "BTC" → "BTC". The network is kept separately. */
export const assetOf = (inv: TribitInvoice) => inv.currency.code.split('_')[0]!.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);

/** Operation kind by `type`: 'up' (or missing, as in older docs examples) = payment, 'dw' = withdrawal. */
export function kindOf(inv: TribitInvoice): 'payment' | 'withdrawal' | 'unknown' {
  const t = (inv.type ?? 'up').toString().toLowerCase();
  return t === 'up' ? 'payment' : t === 'dw' ? 'withdrawal' : 'unknown';
}
/** Withdrawals count only once TriBit marks them done. */
export const WITHDRAWAL_DONE = new Set(['paid', 'overpaid']);

export const externalIdOf = (uuid: string) => (uuid.startsWith('INV-') ? uuid : `INV-${uuid}`);

/** Body for the app's own crypto-transaction pipeline (cryptoInputSchema). Null when nothing was paid. */
export function toCryptoInput(inv: TribitInvoice, accountId: string | null) {
  const amount = new Decimal(dec(inv.amount_paid));
  const usd = new Decimal(dec(inv.amount_paid_usd));
  if (amount.lte(0) || usd.lte(0)) return null;
  const hashes = (inv.tx_list ?? []).filter((h) => typeof h === 'string' && h.trim());
  const order = inv.order_id && inv.order_id !== 'None' ? inv.order_id : null;
  const at = tribitTime(inv.date_finished) ?? tribitTime(inv.created);
  if (!at) return null;
  const notes = [
    `TriBit ${externalIdOf(inv.uuid)} · status ${inv.status}`,
    order ? `order ${order}` : null,
    hashes.length > 1 ? `tx: ${hashes.join(', ')}` : null,
    inv.test_mode ? 'TEST MODE' : null,
  ].filter(Boolean).join(' · ');
  return {
    transactionAt: at,
    assetCode: assetOf(inv),
    network: inv.currency.network?.code ?? null,
    amountCrypto: amount.toFixed(),
    exchangeRate: usd.div(amount).toDecimalPlaces(12).toFixed(),
    networkFeeCrypto: dec(inv.fee),
    providerFeeUsd: dec(inv.service_fee_usd),
    provider: 'TriBit',
    walletAddress: inv.address ? String(inv.address).slice(0, 200) : null,
    txHash: hashes[0]?.slice(0, 200) ?? null,
    accountId,
    customerId: null as string | null,
    productId: null as string | null,
    paymentStatus: STATUS_MAP[inv.status] ?? 'pending',
    settlementStatus: 'unsettled' as const,
    notes,
    recordAsIncome: true,
  };
}
