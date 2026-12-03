import type { FastifyInstance } from 'fastify';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { changePasswordSchema, loginSchema, setupSchema, type MeResponse } from '@metra/shared';
import type { Config } from '../../config';
import type { Db } from '../../db/client';
import { memberships, organizations, sessions, users } from '../../db/schema';
import { getDummyHash, hashPassword, verifyPassword } from '../../lib/password';
import { writeAudit } from '../../lib/audit';
import { badRequest, conflict, unauthorized } from '../../lib/errors';
import { auditCtx, clearSessionCookie, createSession, SESSION_COOKIE } from '../../plugins/auth';
import { provisionOrganization } from '../system/provision';
import { createHash } from 'node:crypto';

export default async function authRoutes(app: FastifyInstance, { db, config }: { db: Db; config: Config }) {
  const loginRateLimit = { rateLimit: { max: 10, timeWindow: '15 minutes' } };

  /** Whether the first-run setup still needs to happen (no users yet). */
  app.get('/status', async () => {
    const [{ n }] = (await db.select({ n: count() }).from(users)) as [{ n: number }];
    return { needsSetup: n === 0 };
  });

  app.post('/setup', { config: loginRateLimit }, async (req, reply) => {
    const input = setupSchema.parse(req.body);
    const passwordHash = await hashPassword(input.password);

    await db.transaction(async (tx) => {
      // Serialise concurrent setup attempts; setup is allowed exactly once.
      await tx.execute(sql`lock table users in exclusive mode`);
      const [{ n }] = (await tx.select({ n: count() }).from(users)) as [{ n: number }];
      if (n > 0) throw conflict('Setup has already been completed');

      const [org] = await tx.insert(organizations).values({ name: input.organizationName }).returning();
      const [user] = await tx
        .insert(users)
        .values({ email: input.email, fullName: input.fullName, passwordHash, lastLoginAt: new Date() })
        .returning();
      await tx.insert(memberships).values({ organizationId: org!.id, userId: user!.id, role: 'owner' });
      await provisionOrganization(tx, org!.id, user!.id);

      const ctx = { organizationId: org!.id, userId: user!.id, ip: req.ip };
      await writeAudit(tx, ctx, { action: 'create', entityType: 'organization', entityId: org!.id, after: org });
      await writeAudit(tx, ctx, { action: 'create', entityType: 'user', entityId: user!.id, after: user });
      await createSession(tx, config, reply, req, user!.id, org!.id);
    });
    return reply.code(201).send({ ok: true });
  });

  app.post('/login', { config: loginRateLimit }, async (req, reply) => {
    const input = loginSchema.parse(req.body);
    const [user] = await db
      .select()
      .from(users)
      .where(eq(sql`lower(${users.email})`, input.email))
      .limit(1);

    const valid = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
    if (!user || !valid || user.disabledAt) {
      await writeAudit(db, { organizationId: null, userId: user?.id ?? null, ip: req.ip }, {
        action: 'login', entityType: 'user', entityId: user?.id ?? null, metadata: { success: false, email: input.email },
      });
      throw unauthorized('Invalid email or password');
    }

    const [membership] = await db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, user.id))
      .orderBy(memberships.createdAt)
      .limit(1);
    if (!membership) throw unauthorized('Your account is not a member of any organization');

    await db.transaction(async (tx) => {
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await createSession(tx, config, reply, req, user.id, membership.organizationId);
      await writeAudit(tx, { organizationId: membership.organizationId, userId: user.id, ip: req.ip }, {
        action: 'login', entityType: 'user', entityId: user.id, metadata: { success: true },
      });
    });
    return { ok: true };
  });

  app.post('/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      await db.delete(sessions).where(eq(sessions.id, createHash('sha256').update(token).digest('hex')));
    }
    if (req.auth) await writeAudit(db, auditCtx(req), { action: 'logout', entityType: 'user', entityId: req.auth.userId });
    clearSessionCookie(reply, config);
    return { ok: true };
  });

  app.get('/me', { preHandler: app.requireAuth }, async (req): Promise<MeResponse> => {
    const a = req.auth!;
    return {
      user: { id: a.userId, email: a.email, fullName: a.fullName },
      organization: { id: a.organizationId, name: a.organizationName, reportingCurrency: a.reportingCurrency, role: a.role },
    };
  });

  app.post('/password', { preHandler: app.requireAuth, config: loginRateLimit }, async (req) => {
    const input = changePasswordSchema.parse(req.body);
    const a = req.auth!;
    const [user] = await db.select().from(users).where(eq(users.id, a.userId)).limit(1);
    if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw badRequest('Current password is incorrect');
    }
    const passwordHash = await hashPassword(input.newPassword);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, a.userId));
      // Sign out every other session.
      await tx.delete(sessions).where(and(eq(sessions.userId, a.userId), ne(sessions.id, a.sessionId)));
      await writeAudit(tx, auditCtx(req), {
        action: 'update', entityType: 'user', entityId: a.userId, metadata: { field: 'password' },
      });
    });
    return { ok: true };
  });
}
