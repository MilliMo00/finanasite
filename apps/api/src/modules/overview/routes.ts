import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERIOD_PRESETS, resolvePeriod, todayISO } from '@metra/finance-engine';
import { isoDate } from '@metra/shared';
import type { Db } from '../../db/client';
import { badRequest } from '../../lib/errors';
import { buildOverview } from './service';
import { buildSummary } from './summary';
import { buildFinTable } from './fintable';

export default async function overviewRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  /** Results since the first record, month by month (revenue → gross → before salaries → net). */
  app.get('/summary', async (req) => buildSummary(db, req.auth!.organizationId));
  /** The financial table: months as columns; money in, the four cost lines, profit, users, AI markup. */
  app.get('/fintable', async (req) => buildFinTable(db, req.auth!.organizationId));

  app.get('/', async (req) => {
    const q = z.object({ preset: z.enum(PERIOD_PRESETS).default('30d'), from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
    const today = todayISO();
    let period;
    try {
      period = resolvePeriod(q.preset, today, { from: q.from, to: q.to });
    } catch {
      throw badRequest('Choose a valid custom period (from must be before to)');
    }
    return buildOverview(db, req.auth!.organizationId, period, today);
  });
}
