import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { UserRole } from '@metra/shared';
import type { Config } from '../config';
import type { Db, DbOrTx } from '../db/client';
import { memberships, organizations, sessions, users } from '../db/schema';
import { forbidden, unauthorized } from '../lib/errors';
import type { AuditContext } from '../lib/audit';

export const SESSION_COOKIE = 'metra_session';
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'metra';

export interface AuthState {
  sessionId: string;
  userId: string;
  email: string;
  fullName: string;
  organizationId: string;
  organizationName: string;
  reportingCurrency: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthState | null;
  }
  interface FastifyInstance {
    requireAuth: (req: FastifyRequest) => Promise<void>;
    requireRole: (...roles: UserRole[]) => (req: FastifyRequest) => Promise<void>;
  }
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(
  db: DbOrTx,
  config: Config,
  reply: FastifyReply,
  req: FastifyRequest,
  userId: string,
  organizationId: string,
) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 86_400_000);
  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    organizationId,
    expiresAt,
    ip: req.ip,
    userAgent: req.headers['user-agent']?.slice(0, 300) ?? null,
  });
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.COOKIE_SECURE,
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: Config) {
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.COOKIE_SECURE });
}

export function auditCtx(req: FastifyRequest): AuditContext {
  return { organizationId: req.auth?.organizationId ?? null, userId: req.auth?.userId ?? null, ip: req.ip };
}

/** Roles allowed to create/edit/delete business records. */
export const WRITE_ROLES: UserRole[] = ['owner', 'admin', 'member'];

export default fp(async function authPlugin(app: FastifyInstance, opts: { db: Db; config: Config }) {
  const { db, config } = opts;
  const allowedOrigins = new Set([new URL(config.WEB_ORIGIN).origin]);

  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req) => {
    // CSRF: state-changing requests must carry a custom header (cannot be sent cross-site
    // without a CORS preflight, which this API never grants) and, if present, a known Origin.
    // Webhooks come from other servers and are verified by the provider's signature instead.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.url.startsWith('/api/webhooks/')) {
      if (req.headers[CSRF_HEADER] !== CSRF_VALUE) throw forbidden('Missing CSRF header');
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.has(origin) && origin !== `${req.protocol}://${req.headers.host}`) {
        throw forbidden('Origin not allowed');
      }
    }

    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const id = hashToken(token);
    const [row] = await db
      .select({
        sessionId: sessions.id,
        expiresAt: sessions.expiresAt,
        lastSeenAt: sessions.lastSeenAt,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        organizationId: organizations.id,
        organizationName: organizations.name,
        reportingCurrency: organizations.reportingCurrency,
        role: memberships.role,
      })
      .from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), isNull(users.disabledAt)))
      .innerJoin(organizations, eq(organizations.id, sessions.organizationId))
      .innerJoin(
        memberships,
        and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId)),
      )
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (!row) return;

    // Sliding expiry: refresh at most once per hour.
    if (Date.now() - row.lastSeenAt.getTime() > 3_600_000) {
      await db
        .update(sessions)
        .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + config.SESSION_TTL_DAYS * 86_400_000) })
        .where(eq(sessions.id, id));
    }
    const { expiresAt: _e, lastSeenAt: _l, ...auth } = row;
    req.auth = auth;
  });

  app.decorate('requireAuth', async (req: FastifyRequest) => {
    if (!req.auth) throw unauthorized();
  });

  app.decorate('requireRole', (...roles: UserRole[]) => async (req: FastifyRequest) => {
    if (!req.auth) throw unauthorized();
    if (!roles.includes(req.auth.role)) throw forbidden();
  });

  // Housekeeping: purge expired sessions at startup.
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
});
