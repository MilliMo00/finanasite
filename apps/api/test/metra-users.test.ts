import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayISO } from '@metra/finance-engine';
import { makeTestApp, setupOwner } from './helpers';

describe('METRA users: totals, departments, connections, models', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  const today = todayISO();
  const ago = (n: number) => addDays(today, -n);
  beforeAll(async () => {
    ctx = await makeTestApp();
    c = await setupOwner(ctx.app);
    const org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    // a: paid 100 days ago and 5 days ago (returning, active). b: once, 45 days ago (sleeping).
    // c: once, 90 days ago (lost). d: first payment 3 days ago (new, active).
    const tops: Array<[string, number, string]> = [['a', 100, '10'], ['a', 5, '20'], ['b', 45, '15'], ['c', 90, '5'], ['d', 3, '30']];
    let i = 0;
    for (const [u, d, usd] of tops) {
      await ctx.sql`insert into metra_topups (organization_id, external_id, metra_user_id, email, amount_usd, occurred_at)
        values (${org}, ${'t' + i++}, ${u}, ${u + '@x.io'}, ${usd}, ${ago(d) + 'T10:00:00Z'})`;
    }
    const spend: Array<[number, string, string, number, number]> = [
      [1, 'crm_ai_daily', '12', 3, 3], [2, 'crm_ai_daily', '10', 2, 2], [1, 'post_simple', '1', 9, 2], [1, 'post_image', '1', 2, 1],
      [4, 'crm_monthly', '45', 1, 1], [6, 'bot_monthly', '25', 2, 1], [10, 'channel_monthly', '10', 3, 2], [40, 'crm_monthly', '45', 1, 1],
    ];
    for (const [d, kind, usd, tx, users] of spend) {
      await ctx.sql`insert into metra_spend_daily (organization_id, day, kind, amount_usd, transactions, users) values (${org}, ${ago(d)}, ${kind}, ${usd}, ${tx}, ${users})`;
    }
    await ctx.sql`insert into metra_ai_usage_daily (organization_id, day, surface, provider, model, calls, cost_usd) values
      (${org}, ${ago(1)}, 'crm', '', 'openai/gpt-4o', 10, '3'), (${org}, ${ago(2)}, 'crm', '', 'openai/gpt-4o-mini', 100, '1'),
      (${org}, ${ago(1)}, 'posts', 'xai', 'grok-4', 5, '0.5'), (${org}, ${ago(50)}, 'crm', '', 'old/model', 1, '9')`;
  });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  it('counts total, active, sleeping, lost, returning and new users', async () => {
    const r = (await c.get('/api/metra/users')).json();
    expect(r.totals).toEqual({ total: 4, active: 2, sleeping: 1, lost: 1, returning: 1, repeatBuyers: 1, newLast30: 1, returnedLast30: 1 });
    const a = r.users.find((u: any) => u.id === 'a');
    expect(a).toMatchObject({ email: 'a@x.io', topups: 2, months: expect.any(Number), paid: '30.00', paid30: '20.00', status: 'active' });
    expect(r.users.find((u: any) => u.id === 'c')).toMatchObject({ status: 'lost', returning: false });
  });

  it('users per department per day, connections paid in the last 30 days, models of the last 30 days', async () => {
    const r = (await c.get('/api/metra/users')).json();
    expect(r.daily).toHaveLength(60);
    expect(r.departments.crm).toMatchObject({ usersYesterday: 3, usersMax30: 3, connections: { crmAccounts: 1, bots: 2 }, revenue30: '92.00' });
    expect(r.departments.crm.usersAvg7).toBeCloseTo(5 / 7, 1);
    // Content per day = the largest content kind that day (post_simple 2 users, post_image 1) → 2.
    expect(r.departments.content).toMatchObject({ usersYesterday: 2, connections: { channels: 3, posts: 11 }, revenue30: '12.00' });
    expect(r.models.crm.map((m: any) => m.model)).toEqual(['openai/gpt-4o', 'openai/gpt-4o-mini']);
    expect(r.models.crm[0]).toMatchObject({ cost: '3.00', costShare: '75.0', calls: 10 });
    expect(r.models.content).toEqual([expect.objectContaining({ model: 'grok-4', provider: 'xai' })]);
  });
});
