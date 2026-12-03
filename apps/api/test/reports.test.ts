import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { client, makeTestApp, setupOwner } from './helpers';

const today = todayISO();
const thisMonth = startOfMonth(today);
/** First-of-month key k months from now, and a date in it. */
const mk = (k: number) => addMonths(thisMonth, k).slice(0, 7);
const md = (k: number, day: number) => `${mk(k)}-${String(day).padStart(2, '0')}`;

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let c: ReturnType<typeof client>;
let ref: any;
const ids: Record<string, string> = {};
const send = (method: 'PUT' | 'DELETE', url: string, body?: unknown) =>
  ctx.app.inject({ method, url, payload: body as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
const cat = (n: string, kind = 'expense') => ref.categories.find((x: any) => x.name === n && !x.parentId && x.kind === kind).id;
const dept = (n: string) => ref.departments.find((d: any) => d.name === n).id;
const ok = async (p: Promise<any>) => { const r = await p; expect(r.statusCode, r.body).toBeLessThan(300); return r.json(); };
const line = (s: any, key: string) => s.rows.find((r: any) => r.key === key);
const byLabel = (s: any, label: string) => s.rows.find((r: any) => r.label === label);

beforeAll(async () => {
  ctx = await makeTestApp();
  c = await setupOwner(ctx.app);
  ref = (await c.get('/api/reference')).json();
  ids.usd = (await ok(c.post('/api/accounts', { name: 'Bank', type: 'bank', currency: 'USD', openingBalance: '1000' }))).id;
  // Last month (k = -1): two revenue categories, a fee, a refund later, expenses, a vendor refund.
  ids.sub = (await ok(c.post('/api/income', { occurredOn: md(-1, 2), amount: '1000', categoryId: cat('Subscriptions', 'income'), feeUsd: '30', accountId: ids.usd }))).id;
  await ok(c.post('/api/income', { occurredOn: md(-1, 3), amount: '500', categoryId: cat('Services', 'income'), accountId: ids.usd }));
  await ok(c.post('/api/income', { occurredOn: md(-1, 4), amount: '777', status: 'pending' })); // never counted
  await ok(c.post('/api/expenses', { occurredOn: md(-1, 5), amount: '400', description: 'Ads', categoryId: cat('Marketing'), accountId: ids.usd }));
  await ok(c.post('/api/expenses', { occurredOn: md(-1, 6), amount: '100', description: 'Server', categoryId: cat('Infrastructure'), accountId: ids.usd }));
  await ok(c.post('/api/expenses', { occurredOn: md(-1, 7), amount: '20', kind: 'refund', description: 'Server credit', categoryId: cat('Infrastructure'), accountId: ids.usd }));
  await ok(c.post('/api/expenses', { occurredOn: md(-1, 8), amount: '999', description: 'Void', status: 'void' }));
  // This month: the refund of last month's subscription payment, a contribution.
  await ok(c.post(`/api/income/${ids.sub}/refunds`, { occurredOn: md(0, 1), amount: '200' }));
  ids.partner = (await ok(c.post('/api/partners', { name: 'P1', sharePercent: 100 }))).id;
  await ok(c.post('/api/partners/contributions', { partnerId: ids.partner, occurredOn: md(0, 1), amount: '300', accountId: ids.usd }));
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('P&L', () => {
  it('splits revenue and costs by category; refunds follow their payment category', async () => {
    const s = (await ok(c.get(`/api/reports/pnl?from=${mk(-1)}&to=${mk(0)}`)));
    expect(s.months).toEqual([`${mk(-1)}-01`, `${mk(0)}-01`]);
    expect(byLabel(s, 'Subscriptions').values).toEqual(['1000.00', '-200.00']);
    expect(byLabel(s, 'Services').values).toEqual(['500.00', '0.00']);
    expect(line(s, 'revenue:total').values).toEqual(['1500.00', '-200.00']);
    expect(line(s, 'fees').values).toEqual(['30.00', '0.00']);
    expect(byLabel(s, 'Marketing').total).toBe('400.00');
    expect(byLabel(s, 'Infrastructure').total).toBe('80.00'); // 100 − 20 vendor refund
    expect(line(s, 'costs:total').values).toEqual(['510.00', '0.00']);
    expect(line(s, 'profit').values).toEqual(['990.00', '-200.00']);
    expect(line(s, 'profit').total).toBe('790.00');
    expect(line(s, 'margin').values).toEqual(['66.0', null]); // no positive revenue → no margin
    // Same definitions as the Overview KPIs.
    const o = (await c.get(`/api/overview?preset=custom&from=${md(-1, 1)}&to=${addDays(`${mk(0)}-01`, -1)}`)).json();
    expect(o.kpis.netProfit.value).toBe(990);
  });

  it('validates the range', async () => {
    expect((await c.get(`/api/reports/pnl?from=${mk(0)}&to=${mk(-1)}`)).statusCode).toBe(400);
    expect((await c.get(`/api/reports/pnl?from=${mk(-40)}&to=${mk(0)}`)).statusCode).toBe(400);
    expect((await c.get('/api/reports/pnl?from=2026-1&to=2026-02')).statusCode).toBe(400);
    expect((await c.get('/api/reports/pnl')).json().months).toHaveLength(12);
  });
});

describe('cash flow', () => {
  it('counts money that moved; transfers are internal', async () => {
    ids.eur = (await ok(c.post('/api/accounts', { name: 'EUR', type: 'bank', currency: 'EUR', openingBalance: '0' }))).id;
    await c.post('/api/exchange-rates', { baseCode: 'EUR', rateDate: md(-2, 1), rate: '1.1' });
    await ok(c.post('/api/transfers', { occurredOn: md(0, 1), fromAccountId: ids.usd, toAccountId: ids.eur, amountSent: '110', amountReceived: '100' }));
    const s = await ok(c.get(`/api/reports/cashflow?from=${mk(-1)}&to=${mk(0)}`));
    expect(line(s, 'customers').values).toEqual(['1500.00', '0.00']); // pending excluded
    expect(line(s, 'fees').values).toEqual(['-30.00', '0.00']);
    expect(line(s, 'refunds').values).toEqual(['0.00', '-200.00']);
    expect(line(s, 'contributions').values).toEqual(['0.00', '300.00']);
    expect(line(s, 'expenses').values).toEqual(['-480.00', '0.00']);
    expect(line(s, 'net').values).toEqual(['990.00', '100.00']);
    expect(s.rows.some((r: any) => /transfer/i.test(r.label))).toBe(false);
  });
});

describe('period comparison', () => {
  it('compares P&L totals and computes change', async () => {
    const r = await ok(c.get(`/api/reports/compare?aFrom=${mk(-1)}&aTo=${mk(-1)}&bFrom=${mk(0)}&bTo=${mk(0)}`));
    const rev = r.rows.find((x: any) => x.key === 'revenue:total');
    expect(rev).toMatchObject({ a: '1500.00', b: '-200.00', change: '1700.00', changePct: '850.0' });
    const svc = r.rows.find((x: any) => x.label === 'Services');
    expect(svc).toMatchObject({ a: '500.00', b: '0.00', changePct: null });
  });
});

describe('alerts', () => {
  it('derives alerts from the records, with codes the UI translates', async () => {
    await ok(c.post('/api/income', { occurredOn: addDays(today, -10), amount: '50', status: 'pending' }));
    await ok(c.post('/api/planned', { description: 'Late invoice', amount: '80', dueOn: addDays(today, -2) }));
    await ok(send('PUT', '/api/budgets', { month: mk(0), departmentId: dept('Operations'), amountUsd: '10' }));
    await ok(c.post('/api/expenses', { occurredOn: today, amount: '50', description: 'Ops', departmentId: dept('Operations'), accountId: ids.eur, currency: 'EUR' }));
    const neg = (await ok(c.post('/api/accounts', { name: 'Overdrawn', type: 'card', currency: 'USD', openingBalance: '0' }))).id;
    await ok(c.post('/api/expenses', { occurredOn: today, amount: '5', description: 'Card fee', accountId: neg }));
    await ok(c.post('/api/partners', { name: 'P2', sharePercent: 0 }));
    await ok(send('PUT', `/api/partners/${ids.partner}`, { name: 'P1', sharePercent: 60 }));

    const { alerts } = await ok(c.get('/api/alerts'));
    const codes = alerts.map((a: any) => a.code);
    expect(codes).toEqual(expect.arrayContaining(['negative_balance', 'overdue_planned', 'pending_income', 'budget_over', 'shares_not_100']));
    expect(alerts.find((a: any) => a.code === 'negative_balance')).toMatchObject({ level: 'critical', link: '/finance', params: { account: 'Overdrawn', currency: 'USD' } });
    expect(alerts.find((a: any) => a.code === 'pending_income').params).toMatchObject({ count: 2, amount: 827 }); // 777 from last month + 50
    expect(alerts.find((a: any) => a.code === 'budget_over').params).toMatchObject({ department: 'Operations', budget: 10 });
    expect(alerts.find((a: any) => a.code === 'overdue_planned').params.names).toBe('Late invoice');
    expect(alerts.find((a: any) => a.code === 'shares_not_100').params.total).toBe(60);
    // Critical first.
    expect(alerts[0].level).toBe('critical');
    // The overview shows the same alerts.
    expect((await c.get('/api/overview?preset=30d')).json().alerts.map((a: any) => a.code)).toEqual(codes);
  });
});

describe('exports', () => {
  it('exports CSV with original amounts, guards formulas and is audited', async () => {
    await ok(c.post('/api/expenses', { occurredOn: md(-1, 9), amount: '12.5', description: '=HYPERLINK("x")' }));
    const gone = (await ok(c.post('/api/expenses', { occurredOn: md(-1, 9), amount: '1', description: 'deleted one' }))).id;
    await ok(send('DELETE', `/api/expenses/${gone}`));
    const res = await c.get(`/api/exports/expenses?from=${md(-1, 1)}&to=${md(-1, 28)}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain(`metra-expenses-${md(-1, 1)}`);
    expect(res.body.startsWith('﻿')).toBe(true);
    const lines = res.body.slice(1).trim().split('\r\n');
    expect(lines[0]!.split(',').slice(0, 4)).toEqual(['date', 'kind', 'status', 'description']);
    expect(lines.some((l) => l.includes('deleted one'))).toBe(false);
    expect(lines.some((l) => l.includes(`"'=HYPERLINK(""x"")"`))).toBe(true);
    expect(lines.some((l) => l.includes(',-') || l.startsWith("'-"))).toBe(false);
    expect(lines).toHaveLength(1 + 5); // 4 seeded last-month expenses + the formula one (void included, deleted excluded)

    const income = await c.get('/api/exports/income');
    expect(income.body).toContain('Subscriptions');
    expect(income.body.split('\r\n')[0]).toContain('amount_usd');
    expect((await c.get('/api/exports/payroll')).statusCode).toBe(400);
    expect((await c.get('/api/exports/expenses?from=2026-02-01&to=2026-01-01')).statusCode).toBe(400);

    const log = (await c.get('/api/audit-logs?action=export')).json();
    const entries = (log.items ?? log).filter((x: any) => x.action === 'export');
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(entries.find((x: any) => x.entityType === 'expenses').metadata).toMatchObject({ rows: 5 });
  });
});
