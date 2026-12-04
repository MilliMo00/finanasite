import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { makeTestApp, setupOwner } from './helpers';

describe('METRA (prepaid) customer metrics and forecast', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  const today = todayISO();
  const cur = startOfMonth(today);
  const m = (k: number) => addMonths(cur, -k); // m(1) = last month
  const dayOf = (d: string) => (d === today ? today : `${d.slice(0, 8)}01`);
  const windowFrom = addDays(today, -29);
  const tops: Array<[string, string, string]> = [];
  // Expected "last 30 days" values follow from the dates (the 1st of last month may fall inside the window).
  const recent = () => tops.filter(([, d]) => dayOf(d) >= windowFrom);
  const mrr30 = () => recent().reduce((s, [, , v]) => s + Number(v), 0);
  const paying30 = () => new Set(recent().map(([u]) => u)).size;
  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
    const org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    // Month −3: a, b. Month −2: a, c (b lost, c new). Month −1: a, b (c lost, b returns). Today: a, d (d new).
    tops.push(
      ['a', m(3), '10'], ['b', m(3), '10'], ['a', m(2), '20'], ['c', m(2), '30'], ['a', m(1), '40'], ['b', m(1), '20'], ['a', today, '50'], ['d', today, '25'],
    );
    let i = 0;
    for (const [u, d, usd] of tops) {
      const day = dayOf(d);
      await ctx.sql`insert into metra_topups (organization_id, external_id, metra_user_id, amount_usd, occurred_at) values (${org}, ${'t' + i++}, ${u}, ${usd}, ${day + 'T10:00:00Z'})`;
      expect((await c.post('/api/income', { occurredOn: day, amount: usd, currency: 'USD', description: 'Top-up' })).statusCode).toBe(201);
    }
    expect((await c.post('/api/employees', { fullName: 'Lead tech', employmentType: 'employee', compensationAmount: '300', payInterval: 'monthly', status: 'active', profitSharePercent: '20', profitShareMinMrr: '5000' })).statusCode).toBe(201);
    expect((await c.post('/api/employees', { fullName: 'AI tech', employmentType: 'employee', compensationAmount: '300', payInterval: 'monthly', status: 'active' })).statusCode).toBe(201);
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  it('MRR = revenue of the last 30 days; paying customers = topped up in the last 30 days', async () => {
    const o = (await c.get('/api/overview?preset=30d')).json();
    expect(o.kpis.mrr).toMatchObject({ status: 'ok', value: mrr30() });
    expect(o.kpis.arr).toMatchObject({ status: 'ok', value: mrr30() * 12 });
    expect(o.kpis.activeCustomers).toMatchObject({ value: paying30(), total: 4 });
  });

  it('SaaS page: series of paying, new, returning and lost customers', async () => {
    const s = (await c.get('/api/saas?months=6')).json();
    expect(s.model).toBe('prepaid');
    const by = (k: number) => s.series.find((x: any) => x.month === m(k));
    expect(by(2)).toMatchObject({ mrr: 50, activeCustomers: 2, newCustomers: 1, churnedCustomers: 1, startCustomers: 2, customerChurnPct: 50 });
    expect(by(1)).toMatchObject({ mrr: 60, activeCustomers: 2, newCustomers: 0, reactivatedCustomers: 1, churnedCustomers: 1 });
    expect(s.kpis.mrr).toMatchObject({ status: 'ok', value: mrr30() });
    expect(s.kpis.activeCustomers).toMatchObject({ status: 'ok', value: paying30() });
    expect(s.kpis.arpu).toMatchObject({ status: 'ok', value: Math.round((mrr30() / paying30()) * 100) / 100 });
    expect(s.kpis.customerChurn.status).toBe('ok');
  });

  it('forecast uses METRA customers, team salaries and the technician bonus', async () => {
    const f = (await c.get('/api/forecast?horizon=3')).json();
    const base = f.scenarios.base;
    expect(base.assumptions).toMatchObject({ revenueModel: 'customers', startingCustomers: paying30(), arpu: Math.round((mrr30() / paying30()) * 100) / 100, salariesMonthly: 600 });
    expect(f.baseline.profitShares).toEqual([{ name: 'Lead tech', pct: 20, minRevenue: 5000 }]);
    expect(base.months[0]).toHaveProperty('bonuses', 0);
    expect(base.months[0]).toHaveProperty('aiCost');
  });
});
