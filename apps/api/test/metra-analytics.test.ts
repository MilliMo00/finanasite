import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestApp, setupOwner } from './helpers';

describe('METRA analytics: departments, AI cost, profit split', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  let org = '';
  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
    org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    const spend = [
      ['2026-10-05', 'post_simple', '10', 20], ['2026-10-05', 'channel_monthly', '30', 1], ['2026-10-06', 'crm_ai_daily', '90', 3],
      ['2026-10-06', 'crm_monthly', '45', 1], ['2026-10-06', 'bot_monthly', '100', 1], ['2026-10-07', 'balance_adjustment', '3000', 9],
      ['2026-11-03', 'crm_ai_daily', '60', 2], ['2026-11-03', 'channel_monthly', '30', 2], ['2026-11-03', 'mystery_kind', '5', 1],
    ] as const;
    for (const [day, kind, usd, tx] of spend) {
      await ctx.sql`insert into metra_spend_daily (organization_id, day, kind, amount_usd, transactions, users) values (${org}, ${day}, ${kind}, ${usd}, ${tx}, 1)`;
    }
    const ai = [
      ['2026-10-06', 'crm', 'openai/gpt-4o-mini', 100, '30'], ['2026-10-06', 'crm', 'openai/gpt-4o', 10, '10'],
      ['2026-10-05', 'posts', 'grok-4.3', 5, '2.5'], ['2026-11-03', 'crm', 'openai/gpt-4o-mini', 50, '20'],
    ] as const;
    for (const [day, surface, model, calls, cost] of ai) {
      await ctx.sql`insert into metra_ai_usage_daily (organization_id, day, surface, model, calls, cost_usd) values (${org}, ${day}, ${surface}, ${model}, ${calls}, ${cost})`;
    }
    const cat = (name: string) => ctx.sql`select id from categories where organization_id = ${org} and name = ${name} and parent_id is null`.then((r) => r[0]!.id);
    // Money: October revenue 6000, November 1000 (top-ups, here entered manually).
    for (const [d, a] of [['2026-10-10', '6000'], ['2026-11-10', '1000']]) {
      expect((await c.post('/api/income', { occurredOn: d, amount: a, currency: 'USD', description: 'Top-ups' })).statusCode).toBe(201);
    }
    // OpenRouter top-up (AI) 100 in October; salaries 600 in October.
    expect((await c.post('/api/expenses', { occurredOn: '2026-10-12', amount: '100', description: 'OpenRouter top-up', categoryId: await cat('AI') })).statusCode).toBe(201);
    expect((await c.post('/api/expenses', { occurredOn: '2026-10-28', amount: '600', description: 'Salaries', categoryId: await cat('Team') })).statusCode).toBe(201);

    const emp = (body: object) => c.post('/api/employees', { employmentType: 'employee', payInterval: 'monthly', compensationCurrency: 'USD', status: 'active', ...body });
    expect((await emp({ fullName: 'Lead tech', compensationAmount: '300', profitSharePercent: '20', profitShareMinMrr: '5000' })).statusCode).toBe(201);
    expect((await emp({ fullName: 'AI tech', compensationAmount: '300' })).statusCode).toBe(201);
    for (const name of ['Owner A', 'Owner B']) expect((await c.post('/api/partners', { name, sharePercent: '50' })).statusCode).toBe(201);
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  it('rejects a profit share above 100%', async () => {
    const r = await c.post('/api/employees', { fullName: 'X', employmentType: 'employee', status: 'active', profitSharePercent: '120' });
    expect(r.statusCode).toBe(400);
  });

  it('splits revenue and AI cost by department, excludes balance adjustments', async () => {
    const r = await c.get('/api/metra/analytics?from=2026-10&to=2026-11');
    expect(r.statusCode).toBe(200);
    const a = r.json();
    const oct = a.months.find((m: any) => m.month === '2026-10');
    expect(oct.content).toEqual({ revenue: '40.00', aiCost: '2.50', margin: '37.50' });
    expect(oct.crm).toEqual({ revenue: '235.00', aiCost: '40.00', margin: '195.00' });
    expect(oct.excluded).toBe('3000.00');
    expect(oct.crmAiRevenue).toBe('90.00');
    expect(oct.crmAiMarkup).toBe('2.25');
    expect(oct.aiPaid).toBe('100.00');
    expect(oct.connections).toEqual({ channels: 1, crmAccounts: 1, bots: 1, posts: 20 });
    const nov = a.months.find((m: any) => m.month === '2026-11');
    expect(nov.otherRevenue).toBe('5.00');
    expect(nov.crmAiMarkup).toBe('3.00');
    expect(a.crmAiTargetMarkup).toBe(3);
    const crmModels = a.models.filter((m: any) => m.department === 'crm');
    expect(crmModels[0]).toMatchObject({ model: 'openai/gpt-4o-mini', calls: 150, callShare: '93.8' });
    expect(a.kinds.find((k: any) => k.kind === 'balance_adjustment').department).toBe('excluded');
  });

  it('technician bonus only above the MRR threshold; the rest is split 50/50 and accumulated', async () => {
    const a = (await c.get('/api/metra/analytics?from=2026-10&to=2026-11')).json();
    const oct = a.split.find((s: any) => s.month === '2026-10');
    // Net profit Oct = 6000 − 100 − 600 = 5300; MRR 6000 ≥ 5000 → 20% = 1060; rest 4240 → 2120 each.
    expect(oct).toMatchObject({ netProfit: '5300.00', mrr: '6000.00', base: '5300.00', bonusTotal: '1060.00', remainder: '4240.00' });
    expect(oct.bonuses).toEqual([expect.objectContaining({ name: 'Lead tech', percent: '20', minMrr: '5000.00', eligible: true, amount: '1060.00' })]);
    expect(oct.owners.map((o: any) => o.amount)).toEqual(['2120.00', '2120.00']);
    const nov = a.split.find((s: any) => s.month === '2026-11');
    // Nov: MRR 1000 < 5000 → no bonus; profit 1000 → 500 each.
    expect(nov).toMatchObject({ netProfit: '1000.00', bonusTotal: '0.00', remainder: '1000.00' });
    expect(nov.bonuses[0]).toMatchObject({ eligible: false, amount: '0.00' });
    expect(a.ownersAccumulated.map((o: any) => o.amount)).toEqual(['2620.00', '2620.00']);
  });

  it('a losing month reduces what owners have accumulated', async () => {
    expect((await c.post('/api/expenses', { occurredOn: '2026-12-05', amount: '1500', description: 'Big December cost' })).statusCode).toBe(201);
    const a = (await c.get('/api/metra/analytics?from=2026-10&to=2026-12')).json();
    expect(a.split.find((s: any) => s.month === '2026-12').owners.map((o: any) => o.amount)).toEqual(['0.00', '0.00']);
    // 2120 + 500 − 750 each.
    expect(a.ownersAccumulated.map((o: any) => o.amount)).toEqual(['1870.00', '1870.00']);
    await ctx.sql`update expenses set deleted_at = now() where description = 'Big December cost'`;
  });

  it('a bonus already paid (Team → Bonuses) is added back before computing the share', async () => {
    const team = (await ctx.sql`select id from categories where organization_id = ${org} and name = 'Team' and parent_id is null`)[0]!.id;
    const bonusSub = (await ctx.sql`select id from categories where parent_id = ${team} and name = 'Bonuses'`)[0]!.id;
    expect((await c.post('/api/expenses', { occurredOn: '2026-10-30', amount: '1060', description: 'Bonus', categoryId: team, subcategoryId: bonusSub })).statusCode).toBe(201);
    const oct = (await c.get('/api/metra/analytics?from=2026-10&to=2026-10')).json().split[0];
    expect(oct).toMatchObject({ netProfit: '4240.00', bonusesPaid: '1060.00', base: '5300.00', bonusTotal: '1060.00', remainder: '4240.00' });
  });
});

describe('Overview summary since the start', () => {
  it('bridges revenue → gross → before salaries → net with a running total', async () => {
    const ctx = await makeTestApp();
    const c = await setupOwner(ctx.app);
    const org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    const cat = (name: string) => ctx.sql`select id from categories where organization_id = ${org} and name = ${name} and parent_id is null`.then((r) => r[0]!.id);
    await c.post('/api/income', { occurredOn: '2026-10-10', amount: '1000', currency: 'USD', description: 'Top-ups' });
    await c.post('/api/income', { occurredOn: '2026-11-10', amount: '2000', currency: 'USD', description: 'Top-ups' });
    await c.post('/api/expenses', { occurredOn: '2026-10-12', amount: '300', description: 'AI usage', categoryId: await cat('AI') });
    await c.post('/api/expenses', { occurredOn: '2026-10-01', amount: '99', description: 'Servers', categoryId: await cat('Infrastructure') });
    await c.post('/api/expenses', { occurredOn: '2026-10-31', amount: '600', description: 'Salaries', categoryId: await cat('Team') });
    await c.post('/api/expenses', { occurredOn: '2026-11-30', amount: '600', description: 'Salaries', categoryId: await cat('Team') });
    const s = (await c.get('/api/overview/summary')).json();
    expect(s.from).toBe('2026-10');
    expect(s.months[0]).toMatchObject({ month: '2026-10', revenue: '1000.00', gross: '700.00', beforeSalaries: '601.00', net: '1.00', cumulative: '1.00' });
    expect(s.months[1]).toMatchObject({ month: '2026-11', net: '1400.00', cumulative: '1401.00' });
    expect(s.totals).toMatchObject({ revenue: '3000.00', ai: '300.00', infra: '99.00', team: '1200.00', net: '1401.00', profitableMonths: 2 });
    await ctx.app.close(); await ctx.sql.end();
  });
});
