import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { auditCtx } from '../../plugins/auth';
import { writeAudit } from '../../lib/audit';
import { badRequest } from '../../lib/errors';
import { buildCashFlow, buildPnl, comparePnl, monthList } from './statements';
import { buildAlerts } from './alerts';
import { EXPORT_DATASETS, exportDataset } from './exports';

const month = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const MAX_MONTHS = 36;

/** Month range; defaults to the last 12 months including the current one. */
function range(q: { from?: string; to?: string }) {
  const thisMonth = startOfMonth(todayISO());
  const to = q.to ? `${q.to}-01` : thisMonth;
  const from = q.from ? `${q.from}-01` : addMonths(to, -11);
  if (from > to) throw badRequest('Choose a valid custom period (from must be before to)');
  if (monthList(from, to).length > MAX_MONTHS) throw badRequest(`Choose a range of up to ${MAX_MONTHS} months`);
  return { from, to };
}

export async function reportRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  const rangeQuery = z.object({ from: month.optional(), to: month.optional() });

  app.get('/pnl', async (req) => {
    const r = range(rangeQuery.parse(req.query));
    return { ...r, ...(await buildPnl(db, req.auth!.organizationId, r.from, r.to)) };
  });

  app.get('/cashflow', async (req) => {
    const r = range(rangeQuery.parse(req.query));
    return { ...r, ...(await buildCashFlow(db, req.auth!.organizationId, r.from, r.to)) };
  });

  app.get('/compare', async (req) => {
    const q = z.object({ aFrom: month, aTo: month, bFrom: month, bTo: month }).parse(req.query);
    const a = range({ from: q.aFrom, to: q.aTo }), b = range({ from: q.bFrom, to: q.bTo });
    return comparePnl(db, req.auth!.organizationId, a, b);
  });
}

export async function alertRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => ({ alerts: await buildAlerts(db, req.auth!.organizationId) }));
}

export async function exportRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/:dataset', async (req, reply) => {
    const { dataset } = z.object({ dataset: z.enum(EXPORT_DATASETS) }).parse(req.params);
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
    if (q.from && q.to && q.from > q.to) throw badRequest('Choose a valid custom period (from must be before to)');
    const org = req.auth!.organizationId;
    const { csv, count } = await exportDataset(db as never, org, dataset, q.from, q.to);
    // Exports are recorded: who took which data out of the system, and when.
    await writeAudit(db, auditCtx(req), { action: 'export', entityType: dataset, metadata: { from: q.from ?? null, to: q.to ?? null, rows: count } });
    const name = `metra-${dataset}${q.from ? `-${q.from}` : ''}${q.to ? `-to-${q.to}` : ''}.csv`;
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('cache-control', 'no-store')
      .send(csv);
  });
}
