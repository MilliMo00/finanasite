import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { addDays, todayISO } from '@metra/finance-engine';
import { client, makeTestApp, setupOwner } from './helpers';
import { auditLogs, categories, memberships, organizations, plannedExpenses, users } from '../src/db/schema';
import { hashPassword } from '../src/lib/password';

const today = todayISO();
const d = (n: number) => addDays(today, -n);

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let c: ReturnType<typeof client>;
let ref: any;
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await makeTestApp();
  c = await setupOwner(ctx.app);
  ref = (await c.get('/api/reference')).json();
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

const put = (url: string, body: unknown) =>
  ctx.app.inject({ method: 'PUT', url, payload: body as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
const del = (url: string) => ctx.app.inject({ method: 'DELETE', url, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });

describe('reference data', () => {
  it('loads provisioned lookups', () => {
    expect(ref.assets.map((a: any) => a.code)).toEqual(expect.arrayContaining(['USD', 'EUR', 'USDT', 'BTC']));
    expect(ref.products).toHaveLength(4);
    const infra = ref.categories.find((x: any) => x.name === 'Infrastructure');
    expect(ref.categories.filter((x: any) => x.parentId === infra.id).map((x: any) => x.name)).toContain('Servers');
  });

  it('creates custom categories and blocks a third level', async () => {
    const top = await c.post('/api/categories', { kind: 'expense', name: 'Events' });
    expect(top.statusCode).toBe(201);
    const sub = await c.post('/api/categories', { kind: 'expense', name: 'Conferences', parentId: top.json().id });
    expect(sub.statusCode).toBe(201);
    expect((await c.post('/api/categories', { kind: 'expense', name: 'X', parentId: sub.json().id })).statusCode).toBe(400);
    expect((await c.post('/api/categories', { kind: 'expense', name: 'events' })).statusCode).toBe(409);
  });
});

describe('accounts, currencies and income', () => {
  it('creates accounts', async () => {
    const usd = await c.post('/api/accounts', { name: 'Main bank', type: 'bank', currency: 'USD', openingBalance: '1000', openingBalanceDate: d(60) });
    const eur = await c.post('/api/accounts', { name: 'EUR bank', type: 'bank', currency: 'EUR', openingBalance: '0' });
    const wallet = await c.post('/api/accounts', { name: 'USDT wallet', type: 'crypto_wallet', currency: 'USDT', network: 'TRON' });
    expect([usd.statusCode, eur.statusCode, wallet.statusCode]).toEqual([201, 201, 201]);
    ids.usd = usd.json().id; ids.eur = eur.json().id; ids.wallet = wallet.json().id;
  });

  it('requires an exchange rate for foreign currency, then uses the latest one', async () => {
    const body = { occurredOn: d(5), amount: '100', currency: 'EUR', accountId: ids.eur, description: 'EUR sale' };
    const noRate = await c.post('/api/income', body);
    expect(noRate.statusCode).toBe(400);
    expect(noRate.json().error.details.fxRate).toBeDefined();
    await c.post('/api/exchange-rates', { baseCode: 'EUR', rateDate: d(30), rate: '1.10' });
    await c.post('/api/exchange-rates', { baseCode: 'EUR', rateDate: d(1), rate: '1.20' }); // after the payment date
    const res = await c.post('/api/income', body);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ fxRate: '1.100000000000000000', amountUsd: '110.0000', source: 'manual' });
  });

  it('rejects currency that does not match the account', async () => {
    const res = await c.post('/api/income', { occurredOn: d(2), amount: '10', currency: 'USD', accountId: ids.eur });
    expect(res.statusCode).toBe(400);
  });

  it('handles partial and full refunds without rewriting history', async () => {
    const p = await c.post('/api/income', { occurredOn: d(10), amount: '200', currency: 'USD', accountId: ids.usd, productId: ref.products[0].id, feeUsd: '6' });
    ids.payment = p.json().id;
    expect((await c.post(`/api/income/${ids.payment}/refunds`, { occurredOn: d(4), amount: '50' })).statusCode).toBe(201);
    expect((await c.get(`/api/income/${ids.payment}`)).json().status).toBe('partially_refunded');
    expect((await c.post(`/api/income/${ids.payment}/refunds`, { occurredOn: d(4), amount: '151' })).statusCode).toBe(400);
    const full = await c.post(`/api/income/${ids.payment}/refunds`, { occurredOn: d(3), amount: '150' });
    expect(full.statusCode).toBe(201);
    const after = (await c.get(`/api/income/${ids.payment}`)).json();
    expect(after.status).toBe('refunded');
    expect(after.amount).toBe('200.000000000000000000');
    expect(after.refunds).toHaveLength(2);
    expect((await del(`/api/income/${ids.payment}`)).statusCode).toBe(409);
    expect((await del(`/api/income/${full.json().id}`)).statusCode).toBe(200);
    expect((await c.get(`/api/income/${ids.payment}`)).json().status).toBe('partially_refunded');
  });

  it('does not count pending payments', async () => {
    await c.post('/api/income', { occurredOn: d(1), amount: '999', currency: 'USD', status: 'pending' });
    const list = (await c.get(`/api/income?from=${d(29)}&to=${today}`)).json();
    // 110 (EUR) + 200 − 50 refund = 260
    expect(list.totals.revenueUsd).toBe('260.0000');
    expect(list.totals.pendingUsd).toBe('999.0000');
  });
});

describe('expenses', () => {
  it('validates subcategory belongs to category and creates vendor by name', async () => {
    const infra = ref.categories.find((x: any) => x.name === 'Infrastructure');
    const servers = ref.categories.find((x: any) => x.name === 'Servers');
    const design = ref.categories.find((x: any) => x.name === 'Design');
    const bad = await c.post('/api/expenses', { occurredOn: d(3), description: 'VPS', amount: '40', categoryId: infra.id, subcategoryId: design.id });
    expect(bad.statusCode).toBe(400);
    const ok = await c.post('/api/expenses', {
      occurredOn: d(3), description: 'VPS', amount: '40', categoryId: infra.id, subcategoryId: servers.id, vendorName: 'Hetzner', accountId: ids.usd,
    });
    expect(ok.statusCode).toBe(201);
    ids.expense = ok.json().id;
    expect(ok.json().vendorId).toBeTruthy();
    const again = await c.post('/api/expenses', { occurredOn: d(2), description: 'VPS 2', amount: '10', vendorName: 'hetzner', status: 'pending' });
    expect(again.json().vendorId).toBe(ok.json().vendorId);
  });

  it('audits updates with only changed fields, and soft-deletes', async () => {
    const before = (await c.get(`/api/expenses/${ids.expense}`)).json();
    const res = await put(`/api/expenses/${ids.expense}`, { ...before, amount: '45', vendorId: before.vendorId });
    expect(res.statusCode).toBe(200);
    const [log] = await ctx.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, ids.expense!), eq(auditLogs.action, 'update')));
    expect(Object.keys(log!.after as object)).toEqual(expect.arrayContaining(['amount', 'amountUsd']));
    expect(Object.keys(log!.after as object)).not.toContain('description');
  });
});

describe('transfers and crypto', () => {
  it('moves money between accounts without touching profit', async () => {
    const before = (await c.get('/api/overview?preset=30d')).json();
    expect((await c.post('/api/transfers', { occurredOn: d(2), fromAccountId: ids.usd, toAccountId: ids.eur, amountSent: '110', amountReceived: '100' })).statusCode).toBe(201);
    const after = (await c.get('/api/overview?preset=30d')).json();
    expect(after.kpis.netProfit.value).toBe(before.kpis.netProfit.value);
    const accounts = (await c.get('/api/accounts')).json();
    const eur = accounts.find((a: any) => a.id === ids.eur);
    expect(Number(eur.balance)).toBe(200); // 100 sale + 100 received
  });

  it('values crypto payments and records them as income with fees', async () => {
    await c.post('/api/exchange-rates', { baseCode: 'USDT', rateDate: d(10), rate: '1' });
    const res = await c.post('/api/crypto', {
      transactionAt: d(1), assetCode: 'USDT', network: 'TRON', amountCrypto: '500', exchangeRate: '0.999',
      networkFeeCrypto: '1', providerFeeUsd: '5', provider: 'TriBit', accountId: ids.wallet, txHash: '0xabc',
    });
    expect(res.statusCode).toBe(201);
    const tx = res.json();
    expect(tx).toMatchObject({ grossValueUsd: '499.5000', networkFeeUsd: '0.9990', netAmountUsd: '493.5010' });
    expect(tx.paymentId).toBeTruthy();
    const pay = (await c.get(`/api/income/${tx.paymentId}`)).json();
    expect(pay).toMatchObject({ amount: '500.000000000000000000', currency: 'USDT', amountUsd: '499.5000', feeUsd: '5.9990', paymentMethod: 'crypto' });
    const wallet = (await c.get('/api/accounts')).json().find((a: any) => a.id === ids.wallet);
    expect(Number(wallet.balance)).toBeCloseTo(500 - 5.999 / 0.999, 6);
    ids.crypto = tx.id;
  });

  it('failed crypto status marks linked income failed (not revenue)', async () => {
    const res = await c.post('/api/crypto', { transactionAt: d(1), assetCode: 'USDT', amountCrypto: '10', exchangeRate: '1', paymentStatus: 'pending' });
    expect(res.json().paymentId).toBeNull();
    const body = { transactionAt: d(1), assetCode: 'USDT', amountCrypto: '10', exchangeRate: '1', paymentStatus: 'confirmed' };
    const confirmed = (await put(`/api/crypto/${res.json().id}`, body)).json();
    expect(confirmed.paymentId).toBeTruthy();
    await put(`/api/crypto/${res.json().id}`, { ...body, paymentStatus: 'failed' });
    expect((await c.get(`/api/income/${confirmed.paymentId}`)).json().status).toBe('failed');
  });
});

describe('overview', () => {
  it('computes KPIs exactly from records', async () => {
    const [org] = await ctx.db.select().from(organizations);
    await ctx.db.insert(plannedExpenses).values({ organizationId: org!.id, description: 'Conference booth', amount: '300', dueOn: addDays(today, 5) });
    const o = (await c.get('/api/overview?preset=30d')).json();
    // revenue: 110 + 200 − 50 + 499.5 = 759.5 ; costs: expenses 45 + fees (6 + 5.999) = 56.999
    expect(o.kpis.revenue.value).toBe(759.5);
    expect(o.kpis.expenses.value).toBe(57);
    expect(o.kpis.netProfit.value).toBe(702.5);
    expect(o.kpis.mrr.status).toBe('insufficient_data');
    expect(o.kpis.cashBalance.status).toBe('ok');
    expect(o.kpis.upcomingExpenses.value).toBe(300);
    expect(o.upcoming[0]).toMatchObject({ kind: 'planned', name: 'Conference booth' });
    expect(o.expensesByCategory.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Infrastructure', 'Payment fees']));
    expect(o.series.length).toBe(30);
    const sorted = (xs: Array<{ value: number }>) => xs.every((x, i) => i === 0 || xs[i - 1]!.value >= x.value);
    expect(o.revenueByProduct.length).toBeGreaterThan(1);
    expect(sorted(o.revenueByProduct)).toBe(true);
    expect(sorted(o.expensesByCategory)).toBe(true);
    expect(o.recentTransactions.length).toBeGreaterThan(0);
  });

  it('rejects an invalid custom period', async () => {
    expect((await c.get('/api/overview?preset=custom&from=2025-05-01&to=2025-04-01')).statusCode).toBe(400);
  });
});

describe('CSV import', () => {
  const csv = [
    'Date,Description,Amount,Currency,Category,Subcategory,Vendor',
    `${d(3)},Figma,"$15.00",USD,Software,Subscriptions,Figma`,
    `${d(3)},Unknown cat,10,USD,Nope,,`,
    `bad-date,Broken,10,USD,,,`,
    `${d(3)},Figma,"$15.00",USD,Software,Subscriptions,Figma`,
  ].join('\n');
  const mapping = { occurredOn: 'Date', description: 'Description', amount: 'Amount', currency: 'Currency', category: 'Category', subcategory: 'Subcategory', vendor: 'Vendor' };

  it('previews without writing anything', async () => {
    const res = await c.post('/api/imports/preview', { entityType: 'expenses', csv, mapping });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totals).toEqual({ rows: 4, ok: 1, duplicates: 1, errors: 2 });
    expect(body.batchId).toBeNull();
    const list = (await c.get('/api/expenses?q=Figma')).json();
    expect(list.total).toBe(0);
  });

  it('commits once and skips duplicates on re-import', async () => {
    const first = (await c.post('/api/imports/commit', { entityType: 'expenses', csv, mapping, fileName: 'bank.csv' })).json();
    expect(first.totals.ok).toBe(1);
    const second = (await c.post('/api/imports/commit', { entityType: 'expenses', csv, mapping })).json();
    expect(second.totals.ok).toBe(0);
    expect(second.totals.duplicates).toBe(2);
    const list = (await c.get('/api/expenses?q=Figma')).json();
    expect(list.total).toBe(1);
    expect(list.items[0].source).toBe('csv_import');
    expect(list.items[0].externalId).toMatch(/^hash:/);
  });

  it('requires mapping of required columns', async () => {
    expect((await c.post('/api/imports/preview', { entityType: 'income', csv: 'a,b\n1,2', mapping: { amount: 'a' } })).statusCode).toBe(400);
  });
});

describe('security', () => {
  it('cannot reference records of another organization', async () => {
    const [other] = await ctx.db.insert(organizations).values({ name: 'Other org' }).returning();
    const [foreignCat] = await ctx.db.insert(categories).values({ organizationId: other!.id, kind: 'expense', name: 'Foreign' }).returning();
    const res = await c.post('/api/expenses', { occurredOn: d(1), description: 'x', amount: '1', categoryId: foreignCat!.id });
    expect(res.statusCode).toBe(400);
    expect((await c.get(`/api/income/${foreignCat!.id}`)).statusCode).toBe(404);
  });

  it('viewers are read-only', async () => {
    const [org] = await ctx.db.select().from(organizations).where(eq(organizations.name, 'METRA AI'));
    const [viewer] = await ctx.db.insert(users).values({ email: 'viewer@example.com', fullName: 'Viewer', passwordHash: await hashPassword('viewer-password') }).returning();
    await ctx.db.insert(memberships).values({ organizationId: org!.id, userId: viewer!.id, role: 'viewer' });
    const v = client(ctx.app);
    await v.post('/api/auth/login', { email: 'viewer@example.com', password: 'viewer-password' });
    expect((await v.get('/api/overview')).statusCode).toBe(200);
    expect((await v.post('/api/income', { occurredOn: d(1), amount: '1' })).statusCode).toBe(403);
  });
});
