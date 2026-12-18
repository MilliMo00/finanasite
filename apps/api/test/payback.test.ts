import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { makeTestApp, setupOwner } from './helpers';

const today = todayISO();
const m = (k: number, day = 10) => `${addMonths(startOfMonth(today), k).slice(0, 7)}-${String(day).padStart(2, '0')}`;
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

describe('payback', () => {
  it('compares what the owners put in with the net profit since the start; contributions do not touch profit', async () => {
    const ok = (r: { statusCode: number; body: string }) => { expect(r.statusCode, r.body).toBeLessThan(300); return JSON.parse(r.body); };
    expect(ok(await c.get('/api/partners/payback'))).toEqual({ hasData: false });

    const a = ok(await c.post('/api/partners', { name: 'Owner A', sharePercent: 50 })).id;
    const b = ok(await c.post('/api/partners', { name: 'Owner B', sharePercent: 50 })).id;
    for (const p of [a, b]) {
      ok(await c.post('/api/partners/contributions', { partnerId: p, occurredOn: m(-4), amount: '500' }));
      ok(await c.post('/api/partners/contributions', { partnerId: p, occurredOn: m(-3), amount: '250' }));
    }
    const profitBefore = (await c.get('/api/overview?preset=12m')).json().kpis.netProfit.value;
    expect(profitBefore).toBe(0);

    // Three closed months: −100, +300, +400; this month +50.
    const pay = (d: string, amount: string) => c.post('/api/income', { occurredOn: d, amount, description: 'sale', status: 'completed' });
    const cost = (d: string, amount: string) => c.post('/api/expenses', { occurredOn: d, amount, description: 'server', status: 'paid' });
    ok(await cost(m(-3), '100'));
    ok(await pay(m(-2), '300'));
    ok(await pay(m(-1), '400'));
    ok(await pay(m(0, 1), '50'));

    const p = ok(await c.get('/api/partners/payback'));
    expect(p).toMatchObject({ hasData: true, invested: '1500.00', earned: '650.00', position: '-850.00', paidBackPct: '43.3', paidBackIn: null, remaining: '850.00' });
    expect(p.pace).toBe('200.00'); // (−100 + 300 + 400) / 3
    expect(p.monthsLeft).toBe(5); // 850 / 200 → 4.25 → 5
    expect(p.lastMonth).toMatchObject({ profit: '400.00', monthsLeft: 3 }); // 850 / 400 → 2.1 → 3
    expect(p.months[0]).toMatchObject({ invested: '1000.00', profit: '0.00', position: '-1000.00' });
    expect(p.months.at(-1)).toMatchObject({ profit: '50.00', cumInvested: '1500.00', position: '-850.00' });

    // Paid back once earned ≥ invested.
    ok(await pay(m(0, 1), '900'));
    const q = ok(await c.get('/api/partners/payback'));
    expect(q).toMatchObject({ position: '50.00', remaining: '0.00', monthsLeft: null, paidBackIn: today.slice(0, 7) });
  });
});
