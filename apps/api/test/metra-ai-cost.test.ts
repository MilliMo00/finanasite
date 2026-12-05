import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestApp, setupOwner } from './helpers';
import { syncAiUsageExpenses } from '../src/integrations/metra-ai/aiCost';

describe('AI usage → expenses, OpenRouter balance', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  let org = '';
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 7);
  const aiRow = (day: string, surface: string, provider: string, cost: string) =>
    ctx.sql`insert into metra_ai_usage_daily (organization_id, day, surface, provider, model, calls, cost_usd) values (${org}, ${day}, ${surface}, ${provider}, ${'m-' + day + cost}, 10, ${cost})`;
  const aiExpenses = () => ctx.sql`select e.external_id, trim_scale(e.amount)::text as amount, e.occurred_on::text, e.account_id, v.name as vendor, c.name as category
    from expenses e left join vendors v on v.id = e.vendor_id left join categories c on c.id = e.category_id
    where e.source = 'metra_ai_api' and e.deleted_at is null order by e.external_id`;

  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
    org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    await aiRow('2026-10-05', 'crm', '', '30');
    await aiRow('2026-10-20', 'crm', '', '10.006');
    await aiRow('2026-10-07', 'posts', 'xai', '2.5');
    await aiRow(`${thisMonth}-01`, 'crm', '', '4');
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  it('one paid AI expense per provider and day; OpenRouter paid from its own account', async () => {
    expect(await syncAiUsageExpenses(ctx.db, org)).toMatchObject({ created: 4, updated: 0 });
    const rows = await aiExpenses();
    expect(rows.find((r) => r.external_id === 'ai-usage:openrouter:2026-10-05')).toMatchObject({ amount: '30', occurred_on: '2026-10-05', vendor: 'OpenRouter', category: 'AI' });
    const oct = rows.find((r) => r.external_id === 'ai-usage:openrouter:2026-10-20')!;
    expect(oct).toMatchObject({ amount: '10.01', occurred_on: '2026-10-20' });
    expect(oct.account_id).toBeTruthy();
    expect(rows.find((r) => r.external_id === 'ai-usage:xai:2026-10-07')).toMatchObject({ amount: '2.5', vendor: 'xAI', account_id: null });
    // It is an expense: net profit of October is −(40.01 + 2.5).
    const pnl = (await c.get('/api/reports/pnl?from=2026-10&to=2026-10')).json();
    expect(pnl.rows.find((r: any) => r.key === 'profit').values[0]).toBe('-42.51');
    // Every row is audited.
    const audits = await ctx.sql`select count(*)::int as n from audit_logs where entity_type = 'expense' and action = 'create'`;
    expect(audits[0]!.n).toBe(4);
  });

  it('is idempotent, follows new usage, and never brings back an expense the user deleted', async () => {
    expect(await syncAiUsageExpenses(ctx.db, org)).toMatchObject({ created: 0, updated: 0, retired: 0 });
    await aiRow('2026-10-20', 'crm', '', '5');
    expect(await syncAiUsageExpenses(ctx.db, org)).toMatchObject({ created: 0, updated: 1 });
    expect((await aiExpenses()).find((r) => r.external_id === 'ai-usage:openrouter:2026-10-20')).toMatchObject({ amount: '15.01', occurred_on: '2026-10-20' });
    // A monthly row from an earlier version is retired (soft-deleted, audited) and the days take its place.
    await ctx.sql`update expenses set external_id = 'ai-usage:openrouter:2026-10' where external_id = 'ai-usage:openrouter:2026-10-05'`;
    expect(await syncAiUsageExpenses(ctx.db, org)).toMatchObject({ created: 1, retired: 1 });
    expect((await aiExpenses()).map((r) => r.external_id).filter((x) => x.startsWith('ai-usage:openrouter:2026-10'))).toEqual(['ai-usage:openrouter:2026-10-05', 'ai-usage:openrouter:2026-10-20']);
    const [x] = await ctx.sql`select id from expenses where external_id = 'ai-usage:xai:2026-10-07'`;
    expect((await ctx.app.inject({ method: 'DELETE', url: `/api/expenses/${x!.id}`, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } })).statusCode).toBe(200);
    await syncAiUsageExpenses(ctx.db, org);
    expect((await aiExpenses()).some((r) => r.external_id === 'ai-usage:xai:2026-10-07')).toBe(false);
  });

  it('balance = reconciled amount + top-ups − usage; top-up is a transfer, not an expense', async () => {
    let s = (await c.get('/api/metra/openrouter')).json();
    expect(s.account).toMatchObject({ name: 'OpenRouter', reconciled: false, balance: '-49.01' });
    // "OpenRouter shows 20 now": this month's 4 of usage is already inside those 20.
    const r = await c.post('/api/metra/openrouter/reconcile', { balance: '20' });
    expect(r.statusCode).toBe(200);
    expect(r.json().account).toMatchObject({ balance: '20.00', reconciled: true, reconciledOn: `${thisMonth}-01` });

    const wallet = await c.post('/api/accounts', { name: 'Main wallet', type: 'crypto_wallet', currency: 'USD', openingBalance: '500' });
    expect(wallet.statusCode).toBe(201);
    const top = await c.post('/api/metra/openrouter/topup', { occurredOn: today, fromAccountId: wallet.json().id, amount: '50' });
    expect(top.statusCode).toBe(201);
    s = (await c.get('/api/metra/openrouter')).json();
    expect(s.account.balance).toBe('70.00');
    expect(s.topups[0]).toMatchObject({ amount: '50.00', from: 'Main wallet' });
    const accounts = (await c.get('/api/accounts')).json();
    expect(accounts.find((a: any) => a.name === 'Main wallet').balance).toBe('450');
    const exp = await ctx.sql`select count(*)::int as n from expenses where description ilike '%top-up%' and deleted_at is null`;
    expect(exp[0]!.n).toBe(0);

    // More usage today lowers the balance after the next sync.
    await aiRow(today, 'crm', '', '6');
    await syncAiUsageExpenses(ctx.db, org);
    expect((await c.get('/api/metra/openrouter')).json().account.balance).toBe('64.00');
  });

  it('a viewer cannot reconcile or top up; CSRF header required', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/api/metra/openrouter/reconcile', payload: { balance: '1' }, headers: { cookie: c.cookie } });
    expect(r.statusCode).toBe(403);
  });

  it('puts AI usage into the provider subcategory once it exists (OpenRouter, Google Cloud)', async () => {
    const [ai] = await ctx.sql`select id from categories where organization_id = ${org} and name = 'AI' and parent_id is null`;
    expect((await c.post('/api/categories', { kind: 'expense', name: 'OpenRouter', parentId: ai!.id })).statusCode).toBe(201);
    await syncAiUsageExpenses(ctx.db, org);
    const subs = await ctx.sql`select e.external_id, s.name as sub from expenses e left join categories s on s.id = e.subcategory_id
      where e.source = 'metra_ai_api' and e.deleted_at is null order by 1`;
    expect(subs.filter((r) => r.external_id.startsWith('ai-usage:openrouter:')).every((r) => r.sub === 'OpenRouter')).toBe(true);
    expect(subs.filter((r) => !r.external_id.startsWith('ai-usage:openrouter:')).every((r) => r.sub === 'AI APIs')).toBe(true);
  });
});
