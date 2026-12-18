import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeTestApp, setupOwner } from './helpers';

process.env.INTEGRATIONS_SECRET = 'test-integrations-secret-0123456789abcdef';
const SECRET = 'project-secret-key';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(payload: Record<string, unknown>, secret = SECRET, alg = 'HS256') {
  const h = b64({ alg, typ: 'JWT' }), p = b64(payload);
  return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
}
const exp = () => Math.floor(Date.now() / 1000) + 300;

function invoice(uuid: string, status: string, over: Record<string, unknown> = {}) {
  return {
    uuid, created: '2026-11-10 09:03:58.958133', date_finished: '2026-11-10 19:27:37.258735', address: 'TXyz',
    currency: { id: 7, code: 'USDT_TRC20', fullcode: 'USDT_TRC20', name: 'Tether', network: { code: 'TRC20', fullname: 'Tron' } },
    status, invoice_status: 'success', tx_list: ['0xabc'], test_mode: false, order_id: 'user-42',
    amount: 100, amount_usd: 100, amount_paid: 100, amount_paid_usd: 100, fee: 1, fee_usd: 1, service_fee: 1.5, service_fee_usd: 1.5,
    received: 97.5, received_usd: 97.5, ...over,
  };
}

let invoices: ReturnType<typeof invoice>[] = [];
const calls: Array<{ path: string; body: any; auth: string | null }> = [];
const parse = (d: string) => { const [dd, mm, yy] = d.split('.'); return `${yy}-${mm}-${dd}`; };

beforeAll(() => {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = String(url).replace('https://api.trybit.com/v2', '');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const auth = (init.headers as Record<string, string>).Authorization ?? null;
    calls.push({ path, body, auth });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (auth !== 'Token good-key') return json({ status: 'error', result: { authorization: 'Unauthorized request.' } }, 401);
    if (path === '/merchant/wallet/balance/all') return json({ status: 'success', result: [] });
    if (path === '/invoice/merchant/list') {
      const from = parse(body.start), to = parse(body.end);
      const inRange = invoices.filter((i) => i.created.slice(0, 10) >= from && i.created.slice(0, 10) <= to);
      return json({ status: 'success', result: inRange.slice(body.offset, body.offset + body.limit), all_count: inRange.length });
    }
    if (path === '/invoice/merchant/info') return json({ status: 'success', result: invoices.filter((i) => body.uuids.includes(i.uuid)) });
    return json({ status: 'error', result: {} }, 404);
  });
});
afterAll(() => vi.unstubAllGlobals());

describe('TriBit integration', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  let webhookPath = '';
  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  const put = (payload: unknown) => ctx.app.inject({ method: 'PUT', url: '/api/integrations/tribit', payload: payload as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
  const tribit = async () => (await c.get('/api/integrations')).json().find((i: any) => i.provider === 'tribit');

  it('rejects a key TriBit does not accept and requires all three keys', async () => {
    expect((await put({ apiKey: 'good-key', shopId: '', secretKey: SECRET, syncFrom: '2026-11-01' })).statusCode).toBe(400);
    const bad = await put({ apiKey: 'wrong', shopId: 'shop', secretKey: SECRET, syncFrom: '2026-11-01' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/rejected the API key/);
  });

  it('connects, stores keys encrypted and shows a webhook URL', async () => {
    const res = await put({ apiKey: 'good-key', shopId: 'shop-1', secretKey: SECRET, syncFrom: '2026-11-01' });
    expect(res.statusCode).toBe(200);
    const t = await tribit();
    expect(t.status).toBe('connected');
    expect(t.implemented).toBe(true);
    expect(t.settings.webhookUrl).toMatch(/\/api\/webhooks\/tribit\/[\w-]{20,}$/);
    webhookPath = new URL(t.settings.webhookUrl).pathname;
    const [row] = await ctx.sql`select encrypted_credentials from integrations where provider = 'tribit'`;
    expect(row!.encrypted_credentials).toMatch(/^v1\./);
    expect(row!.encrypted_credentials).not.toContain('good-key');
    const audit = await ctx.sql`select after::text from audit_logs where entity_type = 'integration' order by created_at desc limit 1`;
    expect(audit[0]!.after).not.toContain('good-key');
  });

  it('imports paid invoices once, skips unpaid and test ones', async () => {
    invoices = [
      invoice('INV-PAID0001', 'paid'),
      invoice('INV-OVER0002', 'overpaid', { amount_paid: 120, amount_paid_usd: 120 }),
      invoice('INV-PART0003', 'partial', { amount_paid: 40, amount_paid_usd: 40 }),
      invoice('INV-OPEN0004', 'created', { amount_paid: 0, amount_paid_usd: 0 }),
      invoice('INV-TEST0005', 'paid', { test_mode: true }),
      invoice('INV-CANC0006', 'canceled', { amount_paid: 0, amount_paid_usd: 0 }),
      invoice('INV-BTC00007', 'paid', { created: '2026-11-20 10:00:00', date_finished: '2026-11-20 11:00:00', currency: { code: 'BTC', name: 'Bitcoin', network: { code: 'bitcoin' } }, amount_paid: 0.001, amount_paid_usd: 95, fee: 0.00001, service_fee_usd: 1.9 }),
    ];
    calls.length = 0;
    const r = await c.post('/api/integrations/tribit/sync');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ created: 4, skipped: 3, errors: 0 });
    expect(calls.every((x) => x.auth === 'Token good-key')).toBe(true);

    const tx = await ctx.sql`select external_id, asset_code, network, amount_crypto::text, exchange_rate::text, gross_value_usd::text, provider_fee_usd::text, payment_status, payment_id from crypto_transactions where source = 'tribit_api' order by external_id`;
    expect(tx.map((t) => [t.external_id, t.payment_status])).toEqual([
      ['INV-BTC00007', 'confirmed'], ['INV-OVER0002', 'confirmed'], ['INV-PAID0001', 'confirmed'], ['INV-PART0003', 'confirming'],
    ]);
    const paid = tx.find((t) => t.external_id === 'INV-PAID0001')!;
    expect(paid).toMatchObject({ asset_code: 'USDT', network: 'TRC20', amount_crypto: '100.000000000000000000', gross_value_usd: '100.0000', provider_fee_usd: '1.5000' });
    expect(Number(tx.find((t) => t.external_id === 'INV-BTC00007')!.exchange_rate)).toBe(95000);
    expect(tx.find((t) => t.external_id === 'INV-PART0003')!.payment_id).toBeNull(); // partial is not income yet

    const pay = await ctx.sql`select amount_usd::text, fee_usd::text, currency, status, source from payments where deleted_at is null order by payments.amount_usd`;
    expect(pay.map((p) => [p.amount_usd, p.currency, p.status, p.source])).toEqual([
      ['95.0000', 'BTC', 'completed', 'tribit_api'], ['100.0000', 'USDT', 'completed', 'tribit_api'], ['120.0000', 'USDT', 'completed', 'tribit_api'],
    ]);
    // provider fee + network fee (1 USDT × rate 1)
    expect(pay.find((p) => p.amount_usd === '100.0000')!.fee_usd).toBe('2.5000');
    const accounts = await ctx.sql`select name, currency, type from financial_accounts where institution = 'TriBit' order by name`;
    expect(accounts.map((a) => a.name)).toEqual(['TriBit BTC', 'TriBit USDT']);
    const audit = await ctx.sql`select count(*)::int as n from audit_logs where entity_type = 'crypto_transaction' and action = 'create'`;
    expect(audit[0]!.n).toBe(4);
  });

  it('a second sync changes nothing', async () => {
    // Later syncs re-read only the last few days; force the whole history to prove idempotency.
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    const r = (await c.post('/api/integrations/tribit/sync')).json();
    expect(r).toMatchObject({ created: 0, updated: 0, unchanged: 4 });
    const n = (await ctx.sql`select count(*)::int as n from crypto_transactions where source = 'tribit_api'`)[0]!.n;
    expect(n).toBe(4);
  });

  it('postback: rejects unsigned, forged and expired tokens', async () => {
    const send = (payload: Record<string, unknown>, path = webhookPath) => ctx.app.inject({ method: 'POST', url: path, payload });
    expect((await send({ invoice_id: 'PART0003', status: 'success' })).statusCode).toBe(401);
    expect((await send({ invoice_id: 'PART0003', token: jwt({ exp: exp() }, 'wrong-secret') })).statusCode).toBe(401);
    expect((await send({ invoice_id: 'PART0003', token: jwt({ exp: Math.floor(Date.now() / 1000) - 5 }) })).statusCode).toBe(401);
    expect((await send({ invoice_id: 'PART0003', token: jwt({ exp: exp() }) }, '/api/webhooks/tribit/unknown-webhook-id')).statusCode).toBe(404);
  });

  it('postback (form-encoded) updates a partial invoice to paid by re-reading it from the API', async () => {
    invoices = invoices.map((i) => (i.uuid === 'INV-PART0003' ? invoice('INV-PART0003', 'paid') : i));
    const form = new URLSearchParams({ status: 'success', invoice_id: 'PART0003', amount_crypto: '999999', currency: 'USDT', order_id: '', token: jwt({ exp: exp() }) });
    const res = await ctx.app.inject({ method: 'POST', url: webhookPath, payload: form.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toBe('Postback received');
    expect(calls.at(-1)).toMatchObject({ path: '/invoice/merchant/info', body: { uuids: ['INV-PART0003'] } });
    const [t] = await ctx.sql`select payment_status, amount_crypto::text, payment_id from crypto_transactions where external_id = 'INV-PART0003'`;
    expect(t).toMatchObject({ payment_status: 'confirmed', amount_crypto: '100.000000000000000000' }); // API value, not the body's 999999
    expect(t!.payment_id).not.toBeNull();
    const n = (await ctx.sql`select count(*)::int as n from payments where deleted_at is null and source = 'tribit_api'`)[0]!.n;
    expect(n).toBe(4);
  });

  it('withdrawals (type dw) become a transfer to own wallet plus a fee expense, never income', async () => {
    // An earlier version imported withdrawals as income: simulate that with an untyped invoice first.
    const wd = invoice('INV-WD000001', 'paid', { created: '2026-11-25 10:00:00', date_finished: '2026-11-25 10:30:00', order_id: 'None', amount_paid: 240, amount_paid_usd: 240, fee: 0, service_fee: 1, service_fee_usd: 1, received: 239, received_usd: 239 });
    delete (wd as any).type;
    invoices = [...invoices, wd as any];
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    await c.post('/api/integrations/tribit/sync');
    const before = await ctx.sql`select count(*)::int as n from payments where deleted_at is null and source = 'tribit_api'`;

    (wd as any).type = 'dw';
    for (const i of invoices) if (i.uuid !== 'INV-WD000001') (i as any).type = 'up';
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    const r = (await c.post('/api/integrations/tribit/sync')).json();
    expect(r).toMatchObject({ errors: 0, updated: 1 });

    const after = await ctx.sql`select count(*)::int as n from payments where deleted_at is null and source = 'tribit_api'`;
    expect(after[0]!.n).toBe(before[0]!.n - 1);
    const [t] = await ctx.sql`select t.amount_sent::text, t.amount_received::text, t.amount_usd::text, t.occurred_on::text, f.name as from_name, f.type as from_type, w.name as to_name, w.type as to_type
      from transfers t join financial_accounts f on f.id = t.from_account_id join financial_accounts w on w.id = t.to_account_id where t.external_id = 'INV-WD000001'`;
    expect(t).toMatchObject({ amount_sent: '240.000000000000000000', amount_received: '239.000000000000000000', amount_usd: '240.0000', occurred_on: '2026-11-25', from_name: 'TriBit USDT', from_type: 'payment_provider', to_type: 'crypto_wallet' });
    const [fee] = await ctx.sql`select e.amount::text, e.amount_usd::text, e.account_id, e.status, c.name as cat from expenses e left join categories c on c.id = e.category_id where e.external_id = 'INV-WD000001:fee'`;
    expect(fee).toMatchObject({ amount: '1.000000000000000000', amount_usd: '1.0000', account_id: null, status: 'paid', cat: 'Administrative' });
    const removedAudit = (await ctx.sql`select count(*)::int as n from audit_logs where action = 'delete' and entity_type = 'payment'`)[0]!.n;
    expect(removedAudit).toBeGreaterThanOrEqual(1);

    // Idempotent
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    expect((await c.post('/api/integrations/tribit/sync')).json()).toMatchObject({ created: 0, updated: 0, removed: 0, errors: 0 });
    const tc = (await ctx.sql`select count(*)::int as n from transfers where external_id = 'INV-WD000001' and deleted_at is null`)[0]!.n;
    expect(tc).toBe(1);

    // Revenue (P&L) does not include the withdrawal; the fee is a cost.
    const pnl = (await c.get('/api/reports/pnl?from=2026-11&to=2026-11')).json();
    const total = pnl.rows.find((x: any) => x.key === 'revenue:total').total;
    expect(Number(total)).toBe(415); // 100 + 120 + 95 + 100 (partial, later paid); the 240 withdrawal is not revenue
  });

  it('a withdrawal entered by hand is taken over by the import, and is not entered again by hand', async () => {
    const accs = (await c.get('/api/accounts')).json();
    const tribitAcc = accs.find((a: any) => a.name === 'TriBit USDT');
    const wallet = (await c.post('/api/accounts', { name: 'Main wallet', type: 'crypto_wallet', currency: 'USDT', openingBalance: '0' })).json();
    const manual = await c.post('/api/transfers', { occurredOn: '2026-11-27', fromAccountId: tribitAcc.id, toAccountId: wallet.id, amountSent: '500' });
    expect(manual.statusCode).toBe(201);
    invoices = [...invoices, invoice('INV-WD000002', 'paid', { type: 'dw', created: '2026-11-27 10:00:00', date_finished: '2026-11-27 10:30:00', order_id: 'None', amount_paid: 500, amount_paid_usd: 500, fee: 0, service_fee: 0, service_fee_usd: 0, received: 500, received_usd: 500 }) as any];
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    expect((await c.post('/api/integrations/tribit/sync')).json()).toMatchObject({ errors: 0 });
    const rows = await ctx.sql`select id, external_id, to_account_id from transfers where deleted_at is null and amount_sent = 500`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: manual.json().id, external_id: 'INV-WD000002', to_account_id: wallet.id });
    // Idempotent after the takeover
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    expect((await c.post('/api/integrations/tribit/sync')).json()).toMatchObject({ created: 0, updated: 0, errors: 0 });
    // Entering it again by hand is refused.
    const again = await c.post('/api/transfers', { occurredOn: '2026-11-28', fromAccountId: tribitAcc.id, toAccountId: wallet.id, amountSent: '500' });
    expect(again.statusCode).toBe(409);
  });

  it('a deleted record is not re-imported, and disconnect keeps the data', async () => {
    const [t] = await ctx.sql`select id from crypto_transactions where external_id = 'INV-OVER0002'`;
    const del = await ctx.app.inject({ method: 'DELETE', url: `/api/crypto/${t!.id}`, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
    expect(del.statusCode).toBe(200);
    await ctx.sql`update integrations set last_synced_at = null where provider = 'tribit'`;
    expect((await c.post('/api/integrations/tribit/sync')).json()).toMatchObject({ created: 0 });

    const off = await ctx.app.inject({ method: 'DELETE', url: '/api/integrations/tribit', headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
    expect(off.statusCode).toBe(200);
    expect((await tribit()).status).toBe('not_connected');
    expect((await c.post('/api/integrations/tribit/sync')).statusCode).toBe(400);
    const n = (await ctx.sql`select count(*)::int as n from crypto_transactions where source = 'tribit_api' and deleted_at is null`)[0]!.n;
    expect(n).toBe(3);
  });
});
