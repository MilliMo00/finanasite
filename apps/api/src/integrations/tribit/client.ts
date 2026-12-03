/**
 * TriBit API v2 client, written against the official docs (docs.trybit.com, API reference v2):
 *   - auth: header `Authorization: Token <API KEY>`, JSON bodies, every call is POST
 *   - POST /invoice/merchant/list  { start: 'dd.mm.yyyy', end: 'dd.mm.yyyy', offset, limit ≤ 100 } → { status, result[], all_count }
 *   - POST /invoice/merchant/info  { uuids: string[] ≤ 100 } → { status, result[] }
 *   - POST /merchant/wallet/balance/all → { status, result[] }   (used only to check the key)
 * Only fields documented there are read. Amounts arrive as JSON numbers; they are converted to
 * decimal strings immediately (see `dec`) and never used in float arithmetic.
 */
import { Decimal } from '@metra/finance-engine';

export const TRIBIT_API = 'https://api.trybit.com/v2';
export const PAGE_SIZE = 100;

export interface TribitInvoice {
  uuid: string;
  created: string;
  date_finished?: string | null;
  address?: string | null;
  currency: { code: string; fullcode?: string; name?: string; network?: { code?: string; fullname?: string } | null };
  status: string;
  /** 'up' = incoming payment (top-up), 'dw' = withdrawal from the TriBit balance (seen in live data). */
  type?: string | null;
  tx_list?: string[] | null;
  test_mode?: boolean;
  order_id?: string | null;
  amount_paid?: number | string | null;
  amount_paid_usd?: number | string | null;
  fee?: number | string | null;
  fee_usd?: number | string | null;
  service_fee?: number | string | null;
  service_fee_usd?: number | string | null;
  received?: number | string | null;
  received_usd?: number | string | null;
}

export class TribitError extends Error {
  constructor(message: string, public readonly status?: number) { super(message); }
}

/** JSON number/string → plain decimal string (no exponent). Missing → '0'. */
export const dec = (v: unknown): string => {
  if (v === null || v === undefined || v === '' || v === 'None') return '0';
  const d = new Decimal(String(v));
  return d.isFinite() ? d.toFixed() : '0';
};

const ddmmyyyy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;

async function call<T>(apiKey: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(TRIBIT_API + path, {
      method: 'POST',
      headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new TribitError(`TriBit is not reachable: ${(e as Error).message}`);
  }
  const text = await res.text();
  let json: { status?: string; result?: unknown } | null = null;
  try { json = JSON.parse(text); } catch { /* handled below */ }
  if (res.status === 401 || res.status === 403 || (json?.result && typeof json.result === 'object' && 'authorization' in (json.result as object))) {
    throw new TribitError('TriBit rejected the API key. Check that it is the API KEY of this project.', res.status);
  }
  if (!res.ok || !json || json.status !== 'success') {
    const detail = json?.result ? JSON.stringify(json.result).slice(0, 300) : text.slice(0, 300);
    throw new TribitError(`TriBit request ${path} failed (HTTP ${res.status}): ${detail}`, res.status);
  }
  return json as T;
}

export async function checkKey(apiKey: string) {
  const r = await call<{ result: unknown[] }>(apiKey, '/merchant/wallet/balance/all');
  return { wallets: Array.isArray(r.result) ? r.result.length : 0 };
}

export async function listInvoices(apiKey: string, start: Date, end: Date, offset: number) {
  const r = await call<{ result: TribitInvoice[]; all_count?: number }>(apiKey, '/invoice/merchant/list', {
    start: ddmmyyyy(start), end: ddmmyyyy(end), offset, limit: PAGE_SIZE,
  });
  return { items: Array.isArray(r.result) ? r.result : [], total: Number(r.all_count ?? 0) };
}

export async function invoiceInfo(apiKey: string, uuids: string[]) {
  const r = await call<{ result: TribitInvoice[] }>(apiKey, '/invoice/merchant/info', { uuids });
  return Array.isArray(r.result) ? r.result : [];
}
