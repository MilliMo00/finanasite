import type { FastifyInstance, InjectOptions } from 'fastify';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { buildApp } from '../src/app';
import { resetDatabase } from './db-reset';

export async function makeTestApp({ reset = true } = {}) {
  if (reset) await resetDatabase();
  const config = loadConfig();
  const { db, sql } = createDb(config.DATABASE_URL);
  const app = await buildApp({ db, config });
  return { app, db, sql, config };
}

/** Tiny cookie-jar client around app.inject. */
export function client(app: FastifyInstance) {
  let cookie = '';
  const request = async (opts: InjectOptions & { csrf?: boolean }) => {
    const { csrf = true, ...rest } = opts;
    const headers: Record<string, string> = { ...(rest.headers as Record<string, string>) };
    if (cookie) headers.cookie = cookie;
    if (csrf && rest.method && rest.method !== 'GET') headers['x-requested-with'] = 'metra';
    const res = await app.inject({ ...rest, headers });
    const set = res.cookies.find((c) => c.name === 'metra_session');
    if (set) cookie = set.value ? `metra_session=${set.value}` : '';
    return res;
  };
  return {
    get: (url: string) => request({ method: 'GET', url }),
    post: (url: string, payload?: unknown, extra: { csrf?: boolean; headers?: Record<string, string> } = {}) =>
      request({ method: 'POST', url, payload: payload as object, ...extra }),
    clearCookie: () => (cookie = ''),
    get cookie() {
      return cookie;
    },
  };
}

export const OWNER = { organizationName: 'METRA AI', fullName: 'Test Owner', email: 'owner@example.com', password: 'correct-horse-battery' };

/** Run first-run setup and return a signed-in client. */
export async function setupOwner(app: FastifyInstance) {
  const c = client(app);
  const res = await c.post('/api/auth/setup', OWNER);
  if (res.statusCode !== 201) throw new Error(`setup failed: ${res.body}`);
  return c;
}
