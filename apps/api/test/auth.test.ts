import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq, sql as dsql } from 'drizzle-orm';
import { client, makeTestApp } from './helpers';
import {
  assets, auditLogs, categories, departments, integrations, payments, products, sessions, users,
} from '../src/db/schema';

const owner = {
  organizationName: 'METRA AI',
  fullName: 'Test Owner',
  email: 'Owner@Example.com',
  password: 'correct-horse-battery',
};

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => {
  ctx = await makeTestApp();
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('first-run setup', () => {
  it('reports that setup is needed on an empty database', async () => {
    const res = await client(ctx.app).get('/api/auth/status');
    expect(res.json()).toEqual({ needsSetup: true });
  });

  it('validates input', async () => {
    const res = await client(ctx.app).post('/api/auth/setup', { ...owner, password: 'short' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.password).toBeDefined();
  });

  it('rejects mutating requests without the CSRF header', async () => {
    const res = await client(ctx.app).post('/api/auth/setup', owner, { csrf: false });
    expect(res.statusCode).toBe(403);
  });

  it('rejects foreign origins', async () => {
    const res = await client(ctx.app).post('/api/auth/setup', owner, { headers: { origin: 'https://evil.example' } });
    expect(res.statusCode).toBe(403);
  });

  it('creates org + owner, provisions defaults and signs in', async () => {
    const c = client(ctx.app);
    const res = await c.post('/api/auth/setup', owner);
    expect(res.statusCode).toBe(201);
    expect(c.cookie).toMatch(/^metra_session=/);

    const me = await c.get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      user: { email: 'owner@example.com', fullName: 'Test Owner' },
      organization: { name: 'METRA AI', reportingCurrency: 'USD', role: 'owner' },
    });

    const [user] = await ctx.db.select().from(users);
    expect(user!.passwordHash).toMatch(/^scrypt\$/);
    expect(user!.passwordHash).not.toContain(owner.password);

    const n = async (t: any) => ((await ctx.db.select({ n: count() }).from(t)) as [{ n: number }])[0].n;
    expect(await n(assets)).toBe(7);
    expect(await n(departments)).toBe(7);
    expect(await n(products)).toBe(4);
    expect(await n(integrations)).toBe(2);
    const topExpense = await ctx.db.select().from(categories).where(dsql`${categories.kind} = 'expense' and ${categories.parentId} is null`);
    expect(topExpense.map((c) => c.name)).toContain('Infrastructure');
    expect(await n(payments)).toBe(0); // no fabricated financial data

    const audit = await ctx.db.select().from(auditLogs);
    expect(audit.map((a) => a.entityType)).toEqual(expect.arrayContaining(['organization', 'user']));
    expect(JSON.stringify(audit)).not.toContain(user!.passwordHash);
  });

  it('refuses a second setup', async () => {
    const res = await client(ctx.app).post('/api/auth/setup', { ...owner, email: 'other@example.com' });
    expect(res.statusCode).toBe(409);
    expect((await client(ctx.app).get('/api/auth/status')).json()).toEqual({ needsSetup: false });
  });
});

describe('login / logout', () => {
  it('rejects wrong password and logs the failed attempt', async () => {
    const res = await client(ctx.app).post('/api/auth/login', { email: owner.email, password: 'wrong-password' });
    expect(res.statusCode).toBe(401);
    const failed = await ctx.db.select().from(auditLogs).where(eq(auditLogs.action, 'login'));
    expect(failed.some((a) => (a.metadata as any)?.success === false)).toBe(true);
  });

  it('logs in case-insensitively, then logs out and invalidates the session', async () => {
    const c = client(ctx.app);
    expect((await c.post('/api/auth/login', { email: 'OWNER@example.com', password: owner.password })).statusCode).toBe(200);
    const token = c.cookie;
    expect((await c.get('/api/auth/me')).statusCode).toBe(200);
    expect((await c.post('/api/auth/logout')).statusCode).toBe(200);

    const replay = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: token } });
    expect(replay.statusCode).toBe(401);
  });

  it('stores only hashed session tokens', async () => {
    const c = client(ctx.app);
    await c.post('/api/auth/login', { email: owner.email, password: owner.password });
    const raw = c.cookie.split('=')[1]!;
    const rows = await ctx.db.select().from(sessions);
    expect(rows.some((r) => r.id === raw)).toBe(false);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.id))).toBe(true);
  });

  it('protects routes', async () => {
    expect((await client(ctx.app).get('/api/integrations')).statusCode).toBe(401);
  });
});

describe('password change', () => {
  it('requires the current password and signs out other sessions', async () => {
    const a = client(ctx.app);
    const b = client(ctx.app);
    await a.post('/api/auth/login', { email: owner.email, password: owner.password });
    await b.post('/api/auth/login', { email: owner.email, password: owner.password });

    expect((await a.post('/api/auth/password', { currentPassword: 'nope', newPassword: 'another-long-pass' })).statusCode).toBe(400);
    expect((await a.post('/api/auth/password', { currentPassword: owner.password, newPassword: 'another-long-pass' })).statusCode).toBe(200);

    expect((await a.get('/api/auth/me')).statusCode).toBe(200);
    expect((await b.get('/api/auth/me')).statusCode).toBe(401);
    owner.password = 'another-long-pass';
  });
});
