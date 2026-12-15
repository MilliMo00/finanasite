import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestApp, setupOwner } from './helpers';
import { buildSnapshot } from '../src/modules/assistant/snapshot';

describe('finance assistant', () => {
  let ctx: Awaited<ReturnType<typeof makeTestApp>>;
  let c: Awaited<ReturnType<typeof setupOwner>>;
  beforeAll(async () => { ctx = await makeTestApp(); c = await setupOwner(ctx.app); });
  afterAll(async () => { await ctx.app.close(); await ctx.sql.end(); });

  it('is off without an API key and says so', async () => {
    expect((await c.get('/api/assistant/status')).json()).toMatchObject({ enabled: false });
    const r = await c.post('/api/assistant/chat', { messages: [{ role: 'user', content: 'Hi' }] });
    expect(r.statusCode).toBe(400);
  });

  it('builds the data snapshot from records, without customer e-mails', async () => {
    const org = (await ctx.sql`select id from organizations limit 1`)[0]!.id;
    await ctx.sql`insert into metra_topups (organization_id, external_id, metra_user_id, email, amount_usd, occurred_at) values (${org}, 'x1', 'u1', 'secret@example.com', '10', now())`.catch(async () =>
      ctx.sql`insert into metra_topups (organization_id, external_id, metra_user_id, amount_usd, occurred_at) values (${org}, 'x1', 'u1', '10', now())`);
    expect((await c.post('/api/income', { occurredOn: new Date().toISOString().slice(0, 10), amount: '100', currency: 'USD', description: 'Top-up' })).statusCode).toBe(201);
    const s = await buildSnapshot(ctx.db, org);
    const json = JSON.stringify(s);
    expect(json).not.toContain('secret@example.com');
    expect(s.financialTableTotals?.revenue).toBe('100.00');
    expect(s.productEarnings.thisMonth).toHaveProperty('earnedOnProduct');
    expect(s.forecastBaseScenario.months.length).toBe(12);
  });
});
