import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { makeTestApp, setupOwner } from './helpers';

describe('Financial table (months as columns)', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  const cur = startOfMonth(todayISO());
  const m = (k: number) => addMonths(cur, -k);
  const ym = (k: number) => m(k).slice(0, 7);
  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
    const org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    const ref = (await c.get('/api/reference')).json();
    const cat = (name: string, parent?: string) => ref.categories.find((x: any) => x.name === name && (parent ? x.parentId === ref.categories.find((p: any) => p.name === parent && !p.parentId).id : !x.parentId)).id;
    const exp = async (k: number, amount: string, categoryId: string, subcategoryId: string | null, vendorName?: string) =>
      expect((await c.post('/api/expenses', { occurredOn: m(k), description: 'x', amount, currency: 'USD', categoryId, subcategoryId, status: 'paid', ...(vendorName ? { vendorName } : {}) })).statusCode).toBe(201);
    // Month −2: revenue 100; salaries 60, servers 10, OpenRouter 20, posts AI 5, TriBit withdrawal fee 1.
    // Month −1: revenue 300; salaries 60, marketing 30, OpenRouter 40.
    for (const [k, amount] of [[2, '100'], [1, '300']] as const) {
      expect((await c.post('/api/income', { occurredOn: m(k), amount, currency: 'USD', description: 'Top-up' })).statusCode).toBe(201);
    }
    await exp(2, '60', cat('Team'), cat('Salaries', 'Team'));
    await exp(2, '10', cat('Infrastructure'), cat('Servers', 'Infrastructure'));
    await exp(2, '20', cat('AI'), cat('AI APIs', 'AI'), 'OpenRouter');
    await exp(2, '5', cat('AI'), cat('AI APIs', 'AI'), 'xAI');
    await exp(2, '1', cat('Administrative'), cat('Banking fees', 'Administrative'), 'TriBit');
    await exp(1, '60', cat('Team'), cat('Salaries', 'Team'));
    await exp(1, '30', cat('Marketing'), cat('Advertising', 'Marketing'));
    await exp(1, '40', cat('AI'), cat('AI APIs', 'AI'), 'OpenRouter');
    // Users: a, b pay in −2; a, c in −1 (b left, c new); b comes back now.
    let i = 0;
    for (const [u, k] of [['a', 2], ['b', 2], ['a', 1], ['c', 1], ['b', 0]] as const) {
      await ctx.sql`insert into metra_topups (organization_id, external_id, metra_user_id, amount_usd, occurred_at) values (${org}, ${'t' + i++}, ${u}, '10', ${m(k) + 'T10:00:00Z'})`;
    }
    await ctx.sql`insert into metra_spend_daily (organization_id, day, kind, amount_usd, transactions, users) values
      (${org}, ${m(1)}, 'crm_ai_daily', '90', 3, 3), (${org}, ${m(1)}, 'channel_monthly', '20', 2, 1), (${org}, ${m(1)}, 'post_simple', '1', 20, 2)`;
    await ctx.sql`insert into metra_ai_usage_daily (organization_id, day, surface, provider, model, calls, cost_usd) values (${org}, ${m(1)}, 'crm', '', 'm', 1, '30'), (${org}, ${m(1)}, 'posts', 'xai', 'grok', 4, '0.5')`;
    await ctx.sql`insert into metra_signups_daily (organization_id, day, signups, deposited, active_deposited, active_without_deposit) values
      (${org}, ${m(1)}, 30, 6, 3, 9), (${org}, ${m(1).slice(0, 8) + "15"}, 10, 4, 2, 1)`;
    // Traffic is counted from 13-Dec-2026 (billing start): the 2026-12-01 row is free-period data.
    await ctx.sql`insert into metra_traffic_daily (organization_id, day, clicks, subscriptions, unsubscribes, bot_starts, registrations, first_deposits, redeposits, fd_revenue_usd, rd_revenue_usd) values
      (${org}, '2026-12-14', 500, 80, 10, 0, 12, 3, 1, '90', '10'), (${org}, '2026-12-01', 999, 9, 0, 0, 9, 9, 0, '999', '0')`;
    await ctx.sql`insert into metra_spend_daily (organization_id, day, kind, amount_usd, transactions, users) values (${org}, '2026-12-14', 'traffic_leads', '7', 14, 1)`;
  });

  it('sign-ups by registration month and the teams\' traffic', async () => {
    const f = (await c.get('/api/overview/fintable')).json();
    const by = (k: number) => f.months.find((x: any) => x.month === ym(k));
    expect(by(1)).toMatchObject({ signups: 40, signupsDeposited: 10, signupConversionPct: '25.0', signupsActive: 15,
      trafficClicks: null });
    const dec = f.months.find((x: any) => x.month === '2026-12');
    expect(dec).toMatchObject({ trafficClicks: 500, trafficSubscriptions: 70, trafficRegistrations: 12, trafficFirstDeposits: 3, trafficTeamRevenue: '100.00', trafficEarned: '7.00' });
    expect(by(2)).toMatchObject({ signups: null, trafficClicks: null });
    expect(f.totals).toMatchObject({ signups: 40, signupConversionPct: '25.0', trafficTeamRevenue: '100.00' });
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  it('splits costs into salaries / OpenRouter / AI for posts / marketing / servers; TriBit fees reduce money in', async () => {
    const f = (await c.get('/api/overview/fintable')).json();
    const by = (k: number) => f.months.find((x: any) => x.month === ym(k));
    expect(by(2)).toMatchObject({ revenue: '100.00', fees: '1.00', netIn: '99.00', salaries: '60.00', tech: '10.00', openrouter: '20.00', aiOther: '5.00', ai: '25.00', other: '0.00', tests: '0.00', costs: '95.00', gross: '74.00', net: '4.00' });
    expect(by(1)).toMatchObject({ revenue: '300.00', marketing: '30.00', openrouter: '40.00', net: '170.00', cumulative: '174.00' });
    // Same net as the Overview summary.
    const s = (await c.get('/api/overview/summary')).json();
    expect(s.totals.net).toBe(f.totals.net);
  });

  it('withdrawals from TriBit and month-end balances', async () => {
    const acc = async (body: object) => { const r = await c.post('/api/accounts', { currency: 'USD', openingBalance: '0', openingBalanceDate: m(2), ...body }); expect(r.statusCode).toBe(201); return r.json().id as string; };
    const tribit = await acc({ name: 'TriBit USD', type: 'payment_provider', institution: 'TriBit', openingBalance: '100' });
    const wallet = await acc({ name: 'Main wallet', type: 'crypto_wallet' });
    const bank = await acc({ name: 'Bank', type: 'bank' });
    expect((await c.post('/api/transfers', { occurredOn: m(1), fromAccountId: tribit, toAccountId: wallet, amountSent: '80' })).statusCode).toBe(201);
    expect((await c.post('/api/transfers', { occurredOn: m(1), fromAccountId: wallet, toAccountId: bank, amountSent: '50' })).statusCode).toBe(201);
    const f = (await c.get('/api/overview/fintable')).json();
    const i = f.months.findIndex((x: any) => x.month === ym(1));
    expect(f.months[i].withdrawn).toBe('80.00');
    expect(f.totals.withdrawn).toBe('80.00');
    const bal = (name: string) => f.balances.find((b: any) => b.name === name).values;
    expect(bal('TriBit')[i - 1]).toBe('100.00');
    expect(bal('TriBit')[i]).toBe('20.00');
    expect(bal('Main wallet')[i]).toBe('30.00');
    expect(bal('Bank')[i]).toBe('50.00');
    // "The wallet has 35 now": the balance becomes 35 and later movements keep counting from it.
    const r = await c.post(`/api/accounts/${wallet}/reconcile`, { balance: '35' });
    expect(r.statusCode).toBe(200);
    expect(r.json().balance).toBe('35');
    expect((await c.post('/api/transfers', { occurredOn: todayISO(), fromAccountId: wallet, toAccountId: bank, amountSent: '5' })).statusCode).toBe(201);
    const accounts = (await c.get('/api/accounts')).json();
    expect(accounts.find((a: any) => a.id === wallet).balance).toBe('30');
  });

  it('users: paying, new, came back, left; spending by product; CRM AI markup', async () => {
    const f = (await c.get('/api/overview/fintable')).json();
    const by = (k: number) => f.months.find((x: any) => x.month === ym(k));
    expect(by(2)).toMatchObject({ payers: 2, newUsers: 2, returned: 0, left: 0 });
    expect(by(1)).toMatchObject({ payers: 2, newUsers: 1, returned: 0, left: 1, arpu: '150.00', crmUsersPerDay: 3, contentUsersPerDay: 2 });
    expect(by(0)).toMatchObject({ payers: 1, newUsers: 0, returned: 1, left: null, partial: true });
    expect(by(1).spending).toMatchObject({ crmAi: '90.00', channels: '20.00', posts: '1.00' });
    expect(by(1)).toMatchObject({ crmAiPaid: '90.00', crmAiCost: '30.00', crmAiEarned: '60.00', crmAiMarkup: '3.00' });
    // All AI: CRM AI 90 + posts 1 paid; 30 CRM cost + 0.5 posts cost.
    // Platform rent: 2 channel charges = 20; earned on the product = net on AI 60.50 + rent 20.
    expect(by(1)).toMatchObject({ rent: '20.00', rentCharges: 2, product: '80.50' });
    expect(by(1)).toMatchObject({ aiPaid: '91.00', aiUsage: '30.50', aiEarned: '60.50', postsAiPaid: '1.00', postsAiCost: '0.50', postsAiEarned: '0.50' });
    expect(f.totals).toMatchObject({ users: 3, revenue: '400.00' });
  });

  it('earnings on AI for a period: paid for AI − AI cost, by part and provider', async () => {
    const r = await c.get(`/api/overview/ai?preset=custom&from=${m(1)}&to=${addMonths(m(1), 1)}`);
    expect(r.statusCode).toBe(200);
    const a = r.json();
    expect(a).toMatchObject({ revenue: '91.00', cost: '30.50', net: '60.50', markup: '2.98', costMissing: false });
    expect(a.parts.crm).toMatchObject({ revenue: '90.00', cost: '30.00', net: '60.00', markup: '3.00' });
    expect(a.parts.posts).toMatchObject({ revenue: '1.00', cost: '0.50', net: '0.50' });
    expect(a.rent).toMatchObject({ revenue: '20.00', charges: 2, parts: { channels: { revenue: '20.00', charges: 2 }, bots: { revenue: '0.00', charges: 0 } } });
    expect(a.product).toBe('80.50');
    expect(a.providers).toEqual([{ provider: 'OpenRouter', cost: '30.00' }, { provider: 'xAI', cost: '0.50' }]);
    expect(a.months).toHaveLength(6);
    expect(a.months.find((x: any) => x.month === ym(1))).toMatchObject({ revenue: '91.00', net: '60.50' });
  });
});
