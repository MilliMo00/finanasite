import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql as dsql } from 'drizzle-orm';
import { makeTestApp, setupOwner } from './helpers';
import { auditLogs, expenses, organizations, payments } from '../src/db/schema';

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let orgId: string;
let owner: Awaited<ReturnType<typeof setupOwner>>;

beforeAll(async () => {
  ctx = await makeTestApp();
  owner = await setupOwner(ctx.app);
  const [org] = await ctx.db.select().from(organizations).limit(1);
  orgId = org!.id;
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('database integrity rules', () => {
  it('audit log is append-only', async () => {
    const [row] = await ctx.db.select().from(auditLogs).limit(1);
    await expect(ctx.db.update(auditLogs).set({ entityType: 'x' }).where(eq(auditLogs.id, row!.id))).rejects.toThrow();
    await expect(ctx.db.delete(auditLogs).where(eq(auditLogs.id, row!.id))).rejects.toThrow();
    await expect(ctx.db.execute(dsql`truncate audit_logs`)).rejects.toThrow();
  });

  it('prevents duplicate imports by (org, source, external_id)', async () => {
    const base = {
      organizationId: orgId, occurredOn: '2026-01-05', amount: '10', amountUsd: '10', source: 'csv_import' as const,
    };
    await ctx.db.insert(payments).values({ ...base, externalId: 'row-1' });
    await expect(ctx.db.insert(payments).values({ ...base, externalId: 'row-1' })).rejects.toThrow();
    // Same external id from another source is a different record.
    await ctx.db.insert(payments).values({ ...base, externalId: 'row-1', source: 'tribit_api' });
    // Manual records without external ids never collide.
    await ctx.db.insert(payments).values({ ...base, source: 'manual' });
    await ctx.db.insert(payments).values({ ...base, source: 'manual' });
  });

  it('rejects non-positive amounts and unlinked refunds', async () => {
    const base = { organizationId: orgId, occurredOn: '2026-01-05', amountUsd: '0', source: 'manual' as const };
    await expect(ctx.db.insert(payments).values({ ...base, amount: '0' })).rejects.toThrow();
    await expect(ctx.db.insert(payments).values({ ...base, amount: '5', kind: 'refund' })).rejects.toThrow();
    await expect(
      ctx.db.insert(expenses).values({ ...base, amount: '-3', description: 'x' }),
    ).rejects.toThrow();
  });

  it('stores amounts exactly', async () => {
    const [row] = await ctx.db
      .insert(payments)
      .values({
        organizationId: orgId, occurredOn: '2026-01-05', amount: '0.123456789012345678', currency: 'ETH',
        fxRate: '3456.78', amountUsd: '426.7600', source: 'manual',
      })
      .returning();
    expect(row!.amount).toBe('0.123456789012345678');
    await ctx.db.execute(dsql`select 1`);
  });
});

describe('integrations', () => {
  it('lists integrations as not connected; TriBit and METRA AI are implemented', async () => {
    const res = await owner.get('/api/integrations');
    expect(res.statusCode).toBe(200);
    const list = res.json() as any[];
    expect(list.map((i) => i.provider).sort()).toEqual(['metra_ai', 'tribit']);
    expect(list.every((i) => i.status === 'not_connected')).toBe(true);
    expect(Object.fromEntries(list.map((i) => [i.provider, i.implemented]))).toEqual({ metra_ai: true, tribit: true });
  });
});
