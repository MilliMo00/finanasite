import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeTestApp, setupOwner } from './helpers';

process.env.INTEGRATIONS_SECRET = 'test-integrations-secret-0123456789abcdef';
const TOKEN = 'export-token';

/** Fake METRA export: one fixed day of data per call window. */
let crmUp = true;
let spendCoins = '4';
/** An older METRA sends no signups_daily / traffic_daily. */
let growthSections = true;
const calls: Array<{ url: string; auth: string | null }> = [];

function exportFor(from: string, to: string) {
  const inWin = (d: string) => d >= from && d < to;
  const day = '2026-12-02';
  const billedDay = '2026-12-14';
  return {
    from, to,
    topups: inWin(day) ? [{ id: 'tx-1', user_id: 'u-1', email: 'a@example.com', amount_usd: '50.0000', created_at: '2026-12-02T10:00:00', invoice_id: 'INV-1', order_id: 'ORD-1' }] : [],
    spend_daily: (inWin(day) ? [
      { date: day, kind: 'channel_daily', coins: spendCoins, transactions: 2, users: 1 },
      { date: day, kind: 'crm_monthly', coins: '45', transactions: 1, users: 1 },
    ] : []).concat(inWin(billedDay) ? [{ date: billedDay, kind: 'traffic_leads', coins: '12.5', transactions: 25, users: 2 }] : []),
    post_ai_daily: inWin(day) ? [{ date: day, provider: 'xai', model: 'grok-4-fast', request_type: 'text', calls: 2, tokens: 1500, cost_usd: '0.015' }] : [],
    crm_available: crmUp,
    crm_ai_daily: crmUp && inWin(day) ? [{ date: day, model: 'deepseek/deepseek-v4-flash', calls: 15, cost_usd: '0.75' }] : [],
    ...(growthSections ? {
      signups_daily: inWin(day) ? [{ date: day, signups: 7, deposited: 2, active_deposited: 1, active_without_deposit: 3 }] : [],
      // Day 2 is before Traffic was billed (13-Dec): stored, but not counted.
      traffic_daily: [
        ...(inWin(day) ? [{ date: day, clicks: 999, subscriptions: 9, unsubscribes: 0, bot_starts: 0, registrations: 9, first_deposits: 9, redeposits: 0, fd_revenue_usd: '999.00', rd_revenue_usd: '0' }] : []),
        ...(inWin(billedDay) ? [{ date: billedDay, clicks: 100, subscriptions: 20, unsubscribes: 2, bot_starts: 5, registrations: 4, first_deposits: 2, redeposits: 1, fd_revenue_usd: '60.00', rd_revenue_usd: '15.50' }] : []),
      ],
    } : {}),
  };
}

beforeAll(() => {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const auth = (init.headers as Record<string, string>).Authorization ?? null;
    calls.push({ url: String(url), auth });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (auth !== `Bearer ${TOKEN}`) return json({ detail: 'Unauthorized' }, 401);
    const u = new URL(String(url));
    if (u.pathname !== '/api/finance-hub/export') return json({ detail: 'Not Found' }, 404);
    return json(exportFor(u.searchParams.get('from')!, u.searchParams.get('to')!));
  });
});
afterAll(() => vi.unstubAllGlobals());

describe('METRA AI integration', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  const put = (payload: unknown) => ctx.app.inject({ method: 'PUT', url: '/api/integrations/metra_ai', payload: payload as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
  const metra = async () => (await c.get('/api/integrations')).json().find((i: any) => i.provider === 'metra_ai');

  it('refuses a token METRA does not accept', async () => {
    const bad = await put({ token: 'wrong', syncFrom: '2026-11-25' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/did not accept the token/);
    expect((await put({ syncFrom: '2026-11-25' })).statusCode).toBe(400);
  });

  it('connects with the token stored encrypted', async () => {
    const res = await put({ token: TOKEN, syncFrom: '2026-11-25' });
    expect(res.statusCode).toBe(200);
    const m = await metra();
    expect(m).toMatchObject({ status: 'connected', implemented: true, settings: { syncFrom: '2026-11-25', baseUrl: 'https://app.metra-ai.org' } });
    const [row] = await ctx.sql`select encrypted_credentials from integrations where provider = 'metra_ai'`;
    expect(row!.encrypted_credentials).toMatch(/^v1\./);
    expect(row!.encrypted_credentials).not.toContain(TOKEN);
    const audit = await ctx.sql`select after::text from audit_logs where entity_type = 'integration' order by created_at desc limit 1`;
    expect(audit[0]!.after).not.toContain(TOKEN);
  });

  it('imports top-ups, spending and AI usage — never as income', async () => {
    calls.length = 0;
    const r = await c.post('/api/integrations/metra_ai/sync');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ topups: 1, spendRows: 3, aiRows: 2, crmMissingDays: 0 });
    expect(calls.every((x) => x.auth === `Bearer ${TOKEN}` && x.url.startsWith('https://app.metra-ai.org/api/finance-hub/export?'))).toBe(true);
    for (const x of calls) {
      const u = new URL(x.url);
      const days = (Date.parse(u.searchParams.get('to')!) - Date.parse(u.searchParams.get('from')!)) / 86_400_000;
      expect(days).toBeGreaterThan(0);
      expect(days).toBeLessThanOrEqual(31);
    }
    const payments = await ctx.sql`select count(*)::int as n from payments`;
    expect(payments[0]!.n).toBe(0);

    const d = (await c.get('/api/metra?from=2026-12-01&to=2026-12-03')).json();
    expect(d.topups).toMatchObject({ count: 1, customers: 1 });
    expect(Number(d.topups.amountUsd)).toBe(50);
    expect(d.topups.items[0]).toMatchObject({ email: 'a@example.com', invoiceId: 'INV-1' });
    expect(d.spendByKind.map((s: any) => [s.kind, Number(s.amountUsd)])).toEqual([['crm_monthly', 45], ['channel_daily', 4]]);
    const crm = d.aiByModel.find((m: any) => m.surface === 'crm');
    expect(crm).toMatchObject({ model: 'deepseek/deepseek-v4-flash', calls: 15 });
  });

  it('a re-sync replaces a day instead of adding to it; top-ups stay unique', async () => {
    spendCoins = '6';
    await ctx.sql`update integrations set last_synced_at = '2026-12-03T00:00:00Z' where provider = 'metra_ai'`;
    expect((await c.post('/api/integrations/metra_ai/sync')).statusCode).toBe(200);
    const d = (await c.get('/api/metra?from=2026-12-01&to=2026-12-03')).json();
    expect(Number(d.spendByKind.find((s: any) => s.kind === 'channel_daily').amountUsd)).toBe(6);
    expect(d.topups.count).toBe(1);
  });

  it('stores sign-ups and traffic; an export without them keeps what was stored', async () => {
    const rows = async () => (await ctx.sql`select (select count(*) from metra_signups_daily)::int as s, (select count(*) from metra_traffic_daily)::int as t,
      (select signups from metra_signups_daily limit 1) as signups, (select fd_revenue_usd::text from metra_traffic_daily limit 1) as fd`)[0]!;
    expect(await rows()).toMatchObject({ s: 1, t: 2 });
    growthSections = false;
    await ctx.sql`update integrations set last_synced_at = '2026-12-03T00:00:00Z' where provider = 'metra_ai'`;
    const r = await c.post('/api/integrations/metra_ai/sync');
    expect(r.json()).toMatchObject({ signupRows: 0, trafficRows: 0 });
    expect(await rows()).toMatchObject({ s: 1, t: 2 });
    growthSections = true;
    const m = (await c.get('/api/metrics?preset=custom&from=2026-12-01&to=2026-12-15')).json();
    expect(m.available).toMatchObject({ signups: true, traffic: true });
    expect(m.signups.current).toMatchObject({ signups: 7, deposited: 2, conversionPct: '28.6', activeDeposited: 1, activeWithoutDeposit: 3, retainedPct: '50.0' });
    expect(m.traffic.current).toMatchObject({ clicks: 100, netSubscriptions: 18, firstDeposits: 2, teamRevenue: '75.50', rates: { subscribePerClickPct: '20.0', fdPerRegistrationPct: '50.0' } });
    // METRA's own money from Traffic: the per-lead charges (billing started 13-Dec).
    expect(m.traffic.metraEarns.current).toMatchObject({ total: '12.50', charges: 25 });
    expect(m.available).toMatchObject({ trafficFrom: '2026-12-14', trafficBillingFrom: '2026-12-13' });
    const ai = (await c.get('/api/overview/ai?preset=custom&from=2026-12-01&to=2026-12-15')).json();
    expect(ai.rent.parts.traffic).toMatchObject({ revenue: '12.50', charges: 25 });
  });

  it('CRM down → previous CRM numbers kept, warning shown', async () => {
    crmUp = false;
    await ctx.sql`update integrations set last_synced_at = '2026-12-03T00:00:00Z' where provider = 'metra_ai'`;
    const r = await c.post('/api/integrations/metra_ai/sync');
    expect(r.json().crmMissingDays).toBeGreaterThan(0);
    const d = (await c.get('/api/metra?from=2026-12-01&to=2026-12-03')).json();
    expect(d.aiByModel.find((m: any) => m.surface === 'crm')).toMatchObject({ calls: 15 });
    expect((await metra()).lastError).toMatch(/CRM data unavailable/);
    crmUp = true;
  });

  it('disconnect forgets the token, data stays', async () => {
    const res = await ctx.app.inject({ method: 'DELETE', url: '/api/integrations/metra_ai', headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
    expect(res.statusCode).toBe(200);
    expect((await metra()).hasCredentials).toBe(false);
    const n = await ctx.sql`select count(*)::int as n from metra_topups`;
    expect(n[0]!.n).toBe(1);
  });
});
