import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { makeTestApp, setupOwner } from './helpers';

const today = todayISO();
let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let c: Awaited<ReturnType<typeof setupOwner>>;
let ref: any;
const ids: Record<string, string> = {};

const req = (method: 'PUT' | 'DELETE', url: string, body?: unknown) =>
  ctx.app.inject({ method, url, payload: body as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
const profit = async () => (await c.get('/api/overview?preset=30d')).json().kpis.netProfit.value as number;

beforeAll(async () => {
  ctx = await makeTestApp();
  c = await setupOwner(ctx.app);
  ref = (await c.get('/api/reference')).json();
  ids.ops = ref.departments.find((d: any) => d.name === 'Operations').id;
  ids.infra = ref.categories.find((x: any) => x.name === 'Infrastructure').id;
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('recurring expenses', () => {
  it('creates a schedule and generates expected payments without counting them', async () => {
    const before = await profit();
    const res = await c.post('/api/recurring', {
      name: 'Hetzner', amount: '100', billingInterval: 'monthly', startOn: addDays(today, -40), departmentId: ids.ops, categoryId: ids.infra,
    });
    expect(res.statusCode).toBe(201);
    ids.rec = res.json().id;
    expect(res.json().nextPaymentOn >= today).toBe(true);
    const occ = (await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}`)).json();
    expect(occ.length).toBeGreaterThanOrEqual(3);
    expect(occ.every((o: any) => o.status === 'expected')).toBe(true);
    expect(await profit()).toBe(before);
    const list = (await c.get('/api/recurring')).json();
    expect(list.summary.monthlyUsd).toBe(100);
    expect(list.summary.annualUsd).toBe(1200);
    expect(list.summary.byDepartment[0]).toEqual({ name: 'Operations', value: 100 });
  });

  it('normalises other intervals and validates custom', async () => {
    await c.post('/api/recurring', { name: 'Domain', amount: '120', billingInterval: 'annually', startOn: today });
    expect((await c.post('/api/recurring', { name: 'X', amount: '1', billingInterval: 'custom', startOn: today })).statusCode).toBe(400);
    const list = (await c.get('/api/recurring')).json();
    expect(list.summary.monthlyUsd).toBe(110);
  });

  it('confirming payment creates the expense, advances the schedule, and can be undone', async () => {
    const before = await profit();
    const [first] = (await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}&status=expected`)).json();
    const paid = await c.post(`/api/recurring/occurrences/${first.id}/pay`, { amount: '105', occurredOn: today });
    expect(paid.statusCode).toBe(201);
    expect(await profit()).toBe(before - 105);
    expect((await c.post(`/api/recurring/occurrences/${first.id}/pay`, {})).statusCode).toBe(409);
    const rec = (await c.get('/api/recurring')).json().items.find((i: any) => i.id === ids.rec);
    expect(rec.nextPaymentOn > first.dueOn).toBe(true);
    const exp = (await c.get(`/api/expenses/${paid.json().id}`)).json();
    expect(exp).toMatchObject({ description: 'Hetzner', departmentId: ids.ops, categoryId: ids.infra, status: 'paid' });

    expect((await req('DELETE', `/api/expenses/${paid.json().id}`)).statusCode).toBe(200);
    const occ = (await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}`)).json().find((o: any) => o.id === first.id);
    expect(occ.status).toBe('expected');
    expect(await profit()).toBe(before);
  });

  it('paid from a USDT wallet: the expense is in USDT and the wallet balance goes down', async () => {
    await c.post('/api/exchange-rates', { baseCode: 'USDT', rateDate: addDays(today, -60), rate: '0.999' });
    const w = await c.post('/api/accounts', { name: 'Wallet', type: 'crypto_wallet', currency: 'USDT', openingBalance: '500', openingBalanceDate: addDays(today, -60) });
    expect(w.statusCode).toBe(201);
    const [o] = (await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}&status=expected`)).json();
    // Another currency needs the amount in that currency.
    expect((await c.post(`/api/recurring/occurrences/${o.id}/pay`, { currency: 'USDT', accountId: w.json().id })).statusCode).toBe(400);
    const paid = await c.post(`/api/recurring/occurrences/${o.id}/pay`, { currency: 'USDT', amount: '100', accountId: w.json().id, occurredOn: today });
    expect(paid.statusCode).toBe(201);
    expect((await c.get(`/api/expenses/${paid.json().id}`)).json()).toMatchObject({ currency: 'USDT', amountUsd: '99.9000', accountId: w.json().id });
    const acc = (await c.get('/api/accounts')).json().find((a: any) => a.id === w.json().id);
    expect(Number(acc.balance)).toBe(400);
    expect((await req('DELETE', `/api/expenses/${paid.json().id}`)).statusCode).toBe(200);
  });

  it('skip, pause and resume', async () => {
    const [o] = (await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}&status=expected`)).json();
    expect((await c.post(`/api/recurring/occurrences/${o.id}/skip`)).json().status).toBe('skipped');
    expect((await c.post(`/api/recurring/occurrences/${o.id}/unskip`)).json().status).toBe('expected');
    await c.post(`/api/recurring/${ids.rec}/status`, { status: 'paused' });
    const future = (await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}&status=expected&from=${today}`)).json();
    expect(future).toHaveLength(0);
    expect((await c.get('/api/recurring')).json().summary.monthlyUsd).toBe(10);
    await c.post(`/api/recurring/${ids.rec}/status`, { status: 'active' });
    expect((await c.get(`/api/recurring/occurrences?recurringId=${ids.rec}&status=expected&from=${today}`)).json().length).toBeGreaterThan(0);
  });
});

describe('planned expenses', () => {
  it('never affects profit until paid', async () => {
    const before = await profit();
    const res = await c.post('/api/planned', { description: 'Conference booth', amount: '500', dueOn: addDays(today, 10), departmentId: ids.ops });
    expect(res.statusCode).toBe(201);
    ids.planned = res.json().id;
    expect((await c.post('/api/planned', { description: 'x', amount: '1', dueOn: today, status: 'paid' })).statusCode).toBe(400);
    expect(await profit()).toBe(before);
    const list = (await c.get('/api/planned?status=open')).json();
    expect(list.summary.next30Usd).toBe(500);

    expect((await c.post(`/api/planned/${ids.planned}/status`, { status: 'approved' })).json().status).toBe('approved');
    const paid = await c.post(`/api/planned/${ids.planned}/pay`, { amount: '480' });
    expect(paid.statusCode).toBe(201);
    expect(await profit()).toBe(before - 480);
    expect((await c.post(`/api/planned/${ids.planned}/pay`, {})).statusCode).toBe(409);
    expect((await req('PUT', `/api/planned/${ids.planned}`, { description: 'x', amount: '1', dueOn: today })).statusCode).toBe(409);
  });

  it('shows overdue items', async () => {
    await c.post('/api/planned', { description: 'Old invoice', amount: '50', dueOn: addDays(today, -3) });
    const list = (await c.get('/api/planned?status=overdue')).json();
    expect(list.items.map((i: any) => i.description)).toEqual(['Old invoice']);
    expect(list.summary.overdueCount).toBe(1);
    const o = (await c.get('/api/overview')).json();
    expect(o.alerts.find((a: any) => a.code === 'overdue_planned')).toMatchObject({ level: 'warning', params: { count: 1, names: 'Old invoice' } });
  });
});

describe('calendar', () => {
  it('combines planned, stored and projected recurring payments', async () => {
    const near = (await c.get(`/api/calendar?from=${today}&to=${addDays(today, 40)}`)).json();
    expect(near.some((i: any) => i.kind === 'recurring' && i.name === 'Hetzner')).toBe(true);
    const far = (await c.get(`/api/calendar?from=${addDays(today, 100)}&to=${addDays(today, 150)}`)).json();
    expect(far.some((i: any) => i.status === 'projected' && i.name === 'Hetzner')).toBe(true);
    expect((await c.get(`/api/calendar?from=${today}&to=${addDays(today, 200)}`)).statusCode).toBe(400);
  });
});

describe('budgets', () => {
  const month = today.slice(0, 7);
  it('compares budget with actual and committed spending', async () => {
    const res = await req('PUT', '/api/budgets', { month, departmentId: ids.ops, amountUsd: '400' });
    expect(res.statusCode).toBe(200);
    const ops = res.json().lines.find((l: any) => l.name === 'Operations');
    // 480 paid via planned item (dated today) in Operations
    expect(ops).toMatchObject({ budget: 400, actual: 480, remaining: -80, variance: 80, variancePct: 20 });
    expect(res.json().totals.overBudgetCount).toBe(1);
    expect(ops.committed).toBeGreaterThanOrEqual(0);
  });

  it('copies a month and clears budgets', async () => {
    const next = addMonths(startOfMonth(today), 1).slice(0, 7);
    const copied = (await c.post('/api/budgets/copy', { fromMonth: month, toMonth: next })).json();
    expect(copied.lines.find((l: any) => l.name === 'Operations').budget).toBe(400);
    const cleared = (await req('PUT', '/api/budgets', { month: next, departmentId: ids.ops, amountUsd: '' })).json();
    expect(cleared.lines.find((l: any) => l.name === 'Operations').budget).toBeNull();
    const year = (await c.get(`/api/budgets/year?year=${today.slice(0, 4)}`)).json();
    expect(year).toHaveLength(12);
  });
});

describe('forecast', () => {
  it('derives a baseline from complete months and projects three scenarios', async () => {
    for (const n of [1, 2, 3]) {
      await c.post('/api/income', { occurredOn: addMonths(startOfMonth(today), -n), amount: String(1000 * (4 - n)), currency: 'USD', feeUsd: '20' });
    }
    const f = (await c.get('/api/forecast?horizon=12')).json();
    expect(f.baseline.historyMonths).toBe(3);
    const base = f.scenarios.base;
    expect(base.months).toHaveLength(12);
    expect(base.assumptions.baseMonthlyRevenue).toBe(2000); // (1000 + 2000 + 3000) / 3
    expect(base.assumptions.revenueModel).toBe('growth');
    expect(base.assumptions.revenueGrowthPct).toBeGreaterThan(0);
    expect(base.assumptions.feeRatePct).toBe(1);
    expect(f.scenarios.conservative.summary.revenue).toBeLessThan(base.summary.revenue);
    expect(f.scenarios.aggressive.summary.revenue).toBeGreaterThan(base.summary.revenue);
    // the recurring Hetzner schedule appears as recurring cost; expenses paid via schedules aren't in "other"
    expect(base.months.some((m: any) => m.recurring >= 100)).toBe(true);
    expect(f.actuals.at(-1).partial).toBe(true);
  });

  it('applies and resets user overrides', async () => {
    expect((await req('PUT', '/api/forecast/assumptions/base', { baseMonthlyRevenue: 5000, revenueGrowthPct: 0, unknown: 1 })).statusCode).toBe(400);
    expect((await req('PUT', '/api/forecast/assumptions/base', { baseMonthlyRevenue: 5000, revenueGrowthPct: 0, includeRecurring: false })).statusCode).toBe(200);
    let f = (await c.get('/api/forecast?horizon=3')).json();
    expect(f.scenarios.base.months.map((m: any) => m.revenue)).toEqual([5000, 5000, 5000]);
    expect(f.scenarios.base.months.every((m: any) => m.recurring === 0)).toBe(true);
    expect(f.scenarios.base.overrides).toEqual({ baseMonthlyRevenue: 5000, revenueGrowthPct: 0, includeRecurring: false });
    await req('PUT', '/api/forecast/assumptions/base', {});
    f = (await c.get('/api/forecast?horizon=3')).json();
    expect(f.scenarios.base.assumptions.baseMonthlyRevenue).toBe(2000);
    expect((await c.get('/api/forecast?horizon=5')).statusCode).toBe(400);
  });
});
