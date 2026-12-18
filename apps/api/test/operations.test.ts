import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayISO } from '@metra/finance-engine';
import { client, makeTestApp, setupOwner } from './helpers';

const today = todayISO();
const month = { from: `${today.slice(0, 7)}-01`, to: today };
const P = `from=${month.from}&to=${month.to}`;

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let c: ReturnType<typeof client>;
let ref: any;
const ids: Record<string, string> = {};
const send = (method: 'PUT' | 'DELETE', url: string, body?: unknown) =>
  ctx.app.inject({ method, url, payload: body as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });
const dept = (n: string) => ref.departments.find((d: any) => d.name === n).id;
const cat = (n: string) => ref.categories.find((x: any) => x.name === n && !x.parentId).id;
const sub = (parent: string, n: string) => ref.categories.find((x: any) => x.name === n && x.parentId === cat(parent)).id;
const expense = async (body: object) => {
  const r = await c.post('/api/expenses', { occurredOn: today, description: 'x', ...body });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};
const balance = async (id: string | undefined) => Number((await c.get('/api/accounts')).json().find((a: any) => a.id === id).balance);

beforeAll(async () => {
  ctx = await makeTestApp();
  c = await setupOwner(ctx.app);
  ref = (await c.get('/api/reference')).json();
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('marketing', () => {
  it('area spend counts department, category and campaign links once each', async () => {
    ids.campaign = (await c.post('/api/campaigns', { name: 'Telegram ads Q4', platform: 'Telegram', budgetUsd: '1000' })).json().id;
    await expense({ amount: '300', campaignId: ids.campaign });
    await expense({ amount: '200', departmentId: dept('Marketing') });
    await expense({ amount: '100', categoryId: cat('Marketing'), subcategoryId: sub('Marketing', 'Influencers') });
    await expense({ amount: '50', departmentId: dept('Operations') });
    await expense({ amount: '70', departmentId: dept('Marketing'), campaignId: ids.campaign, status: 'pending' });
    const m = (await c.get(`/api/marketing?${P}`)).json();
    expect(m.spent).toBe(600);
    expect(m.byCategory).toContainEqual({ name: 'Influencers', value: 100 });
    expect(m.byPlatform).toEqual([{ name: 'Telegram', value: 300 }]);
  });

  it('strategy: links, verdict, results noted over time, cost per sign-up, METRA background', async () => {
    const org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    const bad = await send('PUT', `/api/campaigns/${ids.campaign}`, { name: 'Telegram ads Q4', links: [{ url: 'not a link' }] });
    expect(bad.statusCode).toBe(400);
    const start = addDays(today, -9);
    const upd = await send('PUT', `/api/campaigns/${ids.campaign}`, {
      name: 'Telegram ads Q4', platform: 'Telegram', budgetUsd: '1000', startOn: start, notes: 'Posts in 5 trading channels',
      links: [{ label: 'Channel list', url: 'https://t.me/example' }], outcome: 'worked', conclusion: 'Good for sign-ups',
    });
    expect(upd.statusCode, upd.body).toBe(200);
    // METRA sign-ups: 2 a day in the 10 days before the start, 5 a day since.
    for (let i = -10; i <= 9; i++) {
      await ctx.sql`insert into metra_signups_daily (organization_id, day, signups, deposited, active_deposited, active_without_deposit)
        values (${org}, ${addDays(start, i)}, ${i < 0 ? 2 : 5}, 0, 0, 0)`;
    }
    const url = `/api/campaigns/${ids.campaign}/results`;
    expect((await c.post(url, { observedOn: today })).statusCode).toBe(400);
    const r1 = await c.post(url, { observedOn: addDays(today, -5), audience: 300, signups: 10 });
    expect(r1.statusCode, r1.body).toBe(201);
    expect((await c.post(url, { observedOn: today, signups: 5, paying: 2, revenueUsd: '120', note: 'two weeks later' })).statusCode).toBe(201);

    const camp = (await c.get('/api/campaigns')).json().find((x: any) => x.id === ids.campaign);
    expect(camp).toMatchObject({
      spend: 300, outcome: 'worked', links: [{ label: 'Channel list', url: 'https://t.me/example' }],
      results: { count: 2, audience: 300, signups: 15, paying: 2, revenue: 120, lastOn: today },
      costPerSignup: 20, costPerPaying: 150, budgetUsedPct: 30,
      background: { days: 10, signupsBefore: 20, signupsAfter: 50 },
    });
    const detail = (await c.get(`/api/campaigns/${ids.campaign}`)).json();
    expect(detail.resultLog.map((r: any) => r.note)).toEqual(['two weeks later', null]);
    expect(detail.expenses).toHaveLength(1);
    expect(detail.weeklySignups.reduce((s: number, w: any) => s + w.signups, 0)).toBe(70);

    // Another strategy's id can't reach this result.
    const other = (await c.post('/api/campaigns', { name: 'Other', status: 'draft' })).json();
    const rid = r1.json().id;
    expect((await send('DELETE', `/api/campaigns/${other.id}/results/${rid}`)).statusCode).toBe(404);
    expect((await send('PUT', `${url}/${rid}`, { observedOn: addDays(today, -5), audience: 400 })).statusCode).toBe(200);
    expect((await send('DELETE', `${url}/${rid}`)).statusCode).toBe(200);
    const after = (await c.get('/api/campaigns')).json().find((x: any) => x.id === ids.campaign);
    expect(after.results).toMatchObject({ count: 1, signups: 5, audience: null });
    const m = (await c.get(`/api/marketing?${P}`)).json();
    expect(m.campaignTotals).toMatchObject({ spend: 300, signups: 5, paying: 2, planned: 1, worked: 1 });

    expect((await send('DELETE', `/api/campaigns/${ids.campaign}`)).statusCode).toBe(409);
    expect((await send('DELETE', `/api/campaigns/${other.id}`)).statusCode).toBe(200);
    const audit = await ctx.sql`select count(*)::int as n from audit_logs where entity_type = 'campaign_result'`;
    expect(audit[0]!.n).toBe(4);
  });

  it('SaaS CAC uses the same marketing definition', async () => {
    const m = (await c.get(`/api/marketing?${P}`)).json();
    expect(m.monthly.at(-1).value).toBe(600);
  });
});

describe('content', () => {
  it('project budget vs spent and planned', async () => {
    ids.project = (await c.post('/api/content-projects', { name: 'YouTube series', contentType: 'Video', status: 'in_progress', budgetUsd: '1000' })).json().id;
    const vendor = (await c.post('/api/vendors', { name: 'Anna (editor)' })).json();
    await expense({ amount: '400', contentProjectId: ids.project, vendorId: vendor.id });
    await c.post('/api/planned', { description: 'Thumbnails', amount: '100', dueOn: addDays(today, 5), contentProjectId: ids.project });
    const r = (await c.get(`/api/content?${P}`)).json();
    expect(r.spent).toBe(400);
    expect(r.projects[0]).toMatchObject({ spent: 400, remaining: 600, budgetUsedPct: 40, planned: 100, people: 'Anna (editor)' });
    expect(r.upcoming.map((u: any) => u.name)).toContain('Thumbnails');
    expect(r.byVendor).toEqual([{ name: 'Anna (editor)', value: 400 }]);
  });
});

describe('infrastructure', () => {
  it('servers, AI APIs, recurring and per-product costs', async () => {
    const product = ref.products[0];
    await expense({ amount: '120', categoryId: cat('Infrastructure'), subcategoryId: sub('Infrastructure', 'Servers'), productId: product.id });
    await expense({ amount: '30', categoryId: cat('AI'), subcategoryId: sub('AI', 'AI APIs') });
    await c.post('/api/recurring', { name: 'Domain', amount: '240', billingInterval: 'annually', startOn: addDays(today, 20), departmentId: dept('Infrastructure') });
    const r = (await c.get(`/api/infrastructure?${P}`)).json();
    expect(r.spent).toBe(150);
    expect(r.byCategory).toEqual([{ name: 'Servers', value: 120 }, { name: 'AI APIs', value: 30 }]);
    expect(r.byProduct).toContainEqual({ name: product.name, value: 120 });
    expect(r.recurringMonthlyUsd).toBe(20);
    expect(r.upcoming.some((u: any) => u.name === 'Domain')).toBe(true);
    await send('PUT', '/api/budgets', { month: today.slice(0, 7), departmentId: dept('Infrastructure'), amountUsd: '500' });
    expect((await c.get(`/api/infrastructure?${P}`)).json().monthBudget).toMatchObject({ budget: 500 });
  });
});

describe('team', () => {
  it('records salary and bonus as expenses linked to the person', async () => {
    const before = (await c.get('/api/overview?preset=30d')).json().kpis.netProfit.value;
    ids.emp = (await c.post('/api/employees', { fullName: 'Ivan Petrov', roleTitle: 'Developer', compensationAmount: '3000', payInterval: 'monthly' })).json().id;
    expect((await c.post('/api/employees', { fullName: 'No interval', compensationAmount: '10' })).statusCode).toBe(400);
    expect((await c.post(`/api/employees/${ids.emp}/pay`, { payType: 'salary', amount: '3000', occurredOn: today })).statusCode).toBe(201);
    const bonus = (await c.post(`/api/employees/${ids.emp}/pay`, { payType: 'commission', amount: '500', occurredOn: today })).json();
    expect(bonus).toMatchObject({ description: 'Commission — Ivan Petrov', employeeId: ids.emp, departmentId: dept('Team'), categoryId: cat('Team'), status: 'paid' });
    const t = (await c.get(`/api/team?${P}`)).json();
    expect(t.items[0]).toMatchObject({ fullName: 'Ivan Petrov', monthlyCostUsd: 3000, paidInPeriod: 3500 });
    expect(t.summary).toMatchObject({ committedMonthlyUsd: 3000, paidInPeriod: 3500 });
    expect(t.summary.byPayType).toEqual([{ type: 'salary', name: 'Salary', value: 3000 }, { type: 'commission', name: 'Commission', value: 500 }]);
    expect((await c.get('/api/overview?preset=30d')).json().kpis.netProfit.value).toBe(before - 3500);
    expect((await send('DELETE', `/api/employees/${ids.emp}`)).statusCode).toBe(409);
  });
});

describe('partners & profit distribution', () => {
  it('partner shares cannot exceed 100%', async () => {
    ids.a = (await c.post('/api/partners', { name: 'Nikita', sharePercent: 60 })).json().id;
    ids.b = (await c.post('/api/partners', { name: 'Alex', sharePercent: 40 })).json().id;
    expect((await c.post('/api/partners', { name: 'Third', sharePercent: 10 })).statusCode).toBe(400);
    expect((await c.post('/api/partners', { name: 'Silent', sharePercent: 10, isActive: false })).statusCode).toBe(201);
  });

  it('contributions add cash but are not revenue', async () => {
    ids.usd = (await c.post('/api/accounts', { name: 'Bank USD', type: 'bank', currency: 'USD', openingBalance: '0' })).json().id;
    ids.eur = (await c.post('/api/accounts', { name: 'Bank EUR', type: 'bank', currency: 'EUR', openingBalance: '0' })).json().id;
    const revenueBefore = (await c.get('/api/overview?preset=30d')).json().kpis.revenue.value;
    expect((await c.post('/api/partners/contributions', { partnerId: ids.a, occurredOn: today, amount: '5000', accountId: ids.usd })).statusCode).toBe(201);
    expect(await balance(ids.usd)).toBe(5000);
    expect((await c.get('/api/overview?preset=30d')).json().kpis.revenue.value).toBe(revenueBefore);
    expect((await c.get('/api/partners')).json().partners.find((p: any) => p.id === ids.a).contributedUsd).toBe(5000);
  });

  it('calculates, approves and records a distribution without touching profit', async () => {
    await c.post('/api/income', { occurredOn: '2025-01-10', amount: '10000' });
    await expense({ occurredOn: '2025-01-15', amount: '2000' });
    const period = { periodStart: '2025-01-01', periodEnd: '2025-01-31' };
    const preview = (await c.get('/api/partners/distributions/preview?periodStart=2025-01-01&periodEnd=2025-01-31&retainedPercent=25')).json();
    expect(preview).toMatchObject({ netProfit: '8000.00', distributable: '6000.00', retained: '2000.00' });
    expect(Object.fromEntries(preview.allocations.map((a: any) => [a.partnerName, a.amount]))).toEqual({ Nikita: '3600.00', Alex: '2400.00' });
    const custom = (await c.get(`/api/partners/distributions/preview?periodStart=2025-01-01&periodEnd=2025-01-31&retainedPercent=0&shares=${ids.a}:50,${ids.b}:30`)).json();
    expect(custom).toMatchObject({ distributable: '8000.00', unallocated: '1600.00' });
    expect(Object.fromEntries(custom.allocations.map((a: any) => [a.partnerName, a.amount]))).toEqual({ Nikita: '4000.00', Alex: '2400.00' });

    const d = (await c.post('/api/partners/distributions', { ...period, retainedPercent: 25 })).json();
    expect(d.status).toBe('draft');
    expect((await c.post('/api/partners/distributions', { periodStart: '2025-01-20', periodEnd: '2025-02-10' })).statusCode).toBe(409);
    expect((await send('PUT', `/api/partners/distributions/${d.id}`, { ...period, retainedPercent: 50, shares: [{ partnerId: ids.a, sharePercent: 50 }, { partnerId: ids.b, sharePercent: 50 }] })).json())
      .toMatchObject({ distributableUsd: '4000.0000' });
    expect((await c.post(`/api/partners/distributions/${d.id}/approve`)).json().status).toBe('approved');
    expect((await send('PUT', `/api/partners/distributions/${d.id}`, period)).statusCode).toBe(409);
    expect((await c.post(`/api/partners/distributions/${d.id}/pay`, { paidOn: today, accountId: ids.eur })).statusCode).toBe(400);
    expect((await c.post(`/api/partners/distributions/${d.id}/pay`, { paidOn: today, accountId: ids.usd })).json().status).toBe('paid');

    expect(await balance(ids.usd)).toBe(1000); // 5000 − 2000 − 2000
    const jan = (await c.get('/api/overview?preset=custom&from=2025-01-01&to=2025-01-31')).json();
    expect(jan.kpis.netProfit.value).toBe(8000); // a distribution is not an expense
    const s = (await c.get('/api/partners')).json();
    expect(s.summary.distributedUsd).toBe(4000);
    expect(s.summary.retainedEarningsUsd).toBe(Math.round((s.summary.allTimeProfitUsd - 4000) * 100) / 100);
    expect(s.partners.find((p: any) => p.id === ids.a).distributedUsd).toBe(2000);

    expect((await send('DELETE', `/api/partners/distributions/${d.id}`)).statusCode).toBe(409);
    expect((await c.post(`/api/partners/distributions/${d.id}/cancel`)).json().status).toBe('cancelled');
    expect(await balance(ids.usd)).toBe(5000);
  });

  it('a loss is never distributed', async () => {
    await expense({ occurredOn: '2024-06-10', amount: '300' });
    const d = (await c.post('/api/partners/distributions', { periodStart: '2024-06-01', periodEnd: '2024-06-30' })).json();
    expect(d.distributableUsd).toBe('0.0000');
    expect((await c.post(`/api/partners/distributions/${d.id}/approve`)).statusCode).toBe(409);
  });

  it('everything is audited', async () => {
    const logs = (await c.get('/api/audit-logs?pageSize=200')).json();
    const types = new Set((logs.items ?? logs).map((l: any) => l.entityType));
    for (const t of ['campaign', 'content_project', 'employee', 'partner', 'partner_contribution', 'distribution']) expect(types.has(t), t).toBe(true);
  });
});
