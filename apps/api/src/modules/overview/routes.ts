import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERIOD_PRESETS, resolvePeriod, todayISO } from '@metra/finance-engine';
import { isoDate } from '@metra/shared';
import type { Db } from '../../db/client';
import { badRequest } from '../../lib/errors';
import { buildOverview } from './service';
import { buildSummary } from './summary';
import { buildFinTable } from './fintable';
import { buildAiEconomics } from './aiEconomics';
import { buildFreeMoney } from './freeMoney';

export default async function overviewRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  /** Results since the first record, month by month (revenue → gross → before salaries → net). */
  app.get('/summary', async (req) => buildSummary(db, req.auth!.organizationId));
  /** The financial table: months as columns; money in, the four cost lines, profit, users, AI markup. */
  /** Free money: cash now − what still has to be paid by the end of this month. */
  app.get('/free-money', async (req) => buildFreeMoney(db, req.auth!.organizationId, todayISO()));
  app.get('/fintable', async (req) => buildFinTable(db, req.auth!.organizationId));

  const periodOf = (query: unknown) => {
    const q = z.object({ preset: z.enum(PERIOD_PRESETS).default('30d'), from: isoDate.optional(), to: isoDate.optional() }).parse(query);
    const today = todayISO();
    try {
      return { period: resolvePeriod(q.preset, today, { from: q.from, to: q.to }), today };
    } catch {
      throw badRequest('Choose a valid custom period (from must be before to)');
    }
  };

  app.get('/', async (req) => {
    const { period, today } = periodOf(req.query);
    return buildOverview(db, req.auth!.organizationId, period, today);
  });

  /** Earnings on AI: what customers paid for AI features vs what the AI providers charged. */
  app.get('/ai', async (req) => {
    const { period, today } = periodOf(req.query);
    return buildAiEconomics(db, req.auth!.organizationId, period, today);
  });
}
