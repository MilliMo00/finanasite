import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { makeTestApp, setupOwner } from './helpers';

const today = todayISO();
const monthStart = startOfMonth(today);
let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let c: Awaited<ReturnType<typeof setupOwner>>;

beforeAll(async () => {
  ctx = await makeTestApp();
  c = await setupOwner(ctx.app);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('free money', () => {
  it('is cash (prepaid AI apart) minus what is still due this month, each item once', async () => {
    const ok = (r: { statusCode: number; body: string }) => { expect(r.statusCode, r.body).toBeLessThan(300); return JSON.parse(r.body); };
    const bank = ok(await c.post('/api/accounts', { name: 'Bank', type: 'bank', currency: 'USD', openingBalance: '1000', openingBalanceDate: monthStart })).id;
    ok(await c.post('/api/accounts', { name: 'OpenRouter', type: 'other', currency: 'USD', institution: 'OpenRouter', openingBalance: '80', openingBalanceDate: monthStart }));

    // Two people at 300 a month; one is already paid 100 this month, a bonus to them does not count as salary.
    const a = ok(await c.post('/api/employees', { fullName: 'Anna', compensationAmount: '300', payInterval: 'monthly' })).id;
    ok(await c.post('/api/employees', { fullName: 'Boris', compensationAmount: '300', payInterval: 'monthly' }));
    ok(await c.post(`/api/employees/${a}/pay`, { payType: 'salary', amount: '100', occurredOn: monthStart, accountId: bank }));
    ok(await c.post(`/api/employees/${a}/pay`, { payType: 'bonus', amount: '50', occurredOn: monthStart, accountId: bank }));

    ok(await c.post('/api/recurring', { name: 'Server', amount: '40', billingInterval: 'monthly', startOn: today }));
    ok(await c.post('/api/planned', { description: 'Ads test', amount: '25', dueOn: today }));
    ok(await c.post('/api/planned', { description: 'Next month', amount: '999', dueOn: addMonths(monthStart, 1) }));

    const f = ok(await c.get('/api/overview/free-money'));
    expect(f.prepaidAi).toBe('80.00');
    expect(f.cash).toBe('850.00'); // 1000 − 100 salary − 50 bonus
    expect(f.byKind).toMatchObject({ salary: '500.00', recurring: '40.00', planned: '25.00', distribution: '0.00' });
    expect(f.items.map((i: any) => i.name)).not.toContain('Next month');
    expect(f.toPay).toBe('565.00');
    expect(f.free).toBe('285.00');
    expect(f.monthProfit).toBe('-150.00');
    expect(f.monthAfterPayments).toBe('-715.00');
  });
});
