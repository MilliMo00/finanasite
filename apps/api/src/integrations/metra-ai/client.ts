/**
 * METRA AI read-only export: GET <baseUrl>/api/finance-hub/export?from=YYYY-MM-DD&to=YYYY-MM-DD
 * (`to` exclusive, at most 31 days), header `Authorization: Bearer <token>`.
 * Defined in METRA's backend/routers/finance_hub.py. Amounts arrive as decimal strings.
 */
export const METRA_DEFAULT_URL = 'https://app.metra-ai.org';
export const MAX_WINDOW_DAYS = 31;

export interface MetraExport {
  from: string;
  to: string;
  topups: Array<{ id: string; user_id: string; email: string | null; amount_usd: string; created_at: string; invoice_id: string | null; order_id: string | null }>;
  spend_daily: Array<{ date: string; kind: string; coins: string; transactions: number; users: number }>;
  post_ai_daily: Array<{ date: string; provider: string; model: string; request_type: string; calls: number; tokens: number; cost_usd: string }>;
  crm_available: boolean;
  crm_ai_daily: Array<{ date: string; model: string; calls: number | null; cost_usd: string }>;
  /** Added 17-Dec-2026; absent on an older METRA. deposited / active_* are as of the request. */
  signups_daily?: Array<{ date: string; signups: number; deposited: number; active_deposited: number; active_without_deposit: number }>;
  /** Added 17-Dec-2026; absent on an older METRA. The Traffic section, all teams; *_usd are decimal strings. */
  traffic_daily?: Array<{
    date: string; clicks: number; subscriptions: number; unsubscribes: number; bot_starts: number;
    registrations: number; first_deposits: number; redeposits: number; fd_revenue_usd: string; rd_revenue_usd: string;
  }>;
}

export class MetraError extends Error {
  constructor(message: string, public readonly status?: number) { super(message); }
}

export async function fetchExport(baseUrl: string, token: string, from: string, to: string): Promise<MetraExport> {
  const url = `${baseUrl.replace(/\/$/, '')}/api/finance-hub/export?from=${from}&to=${to}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    throw new MetraError(`METRA AI is not reachable: ${(e as Error).message}`);
  }
  if (res.status === 401) throw new MetraError('METRA AI did not accept the token', 401);
  if (res.status === 404) throw new MetraError('METRA AI export is switched off or the URL is wrong', 404);
  if (!res.ok) throw new MetraError(`METRA AI answered ${res.status}`, res.status);
  const data = (await res.json().catch(() => null)) as MetraExport | null;
  if (!data || !Array.isArray(data.topups) || !Array.isArray(data.spend_daily)) throw new MetraError('Unexpected answer from METRA AI');
  return data;
}
