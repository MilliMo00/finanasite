import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { averageChurnPct, isPayingOn, ltv, saasSeries, snapshot } from '@metra/analytics-engine';
import type { Db, DbOrTx } from '../../db/client';
import { latestRates } from '../../lib/fx';
import { areaCond, expenseRowCond, signedExpenseUsd } from '../finance/ledger';
import { loadSubscriptions, toSpan } from './spans';
import { hasMetraCustomers, metraNow, metraSeries } from './metraSaas';

type Metric = { status: 'ok'; value: number; basis?: string } | { status: 'insufficient_data'; reason: string };
const ok = (value: number, basis?: string): Metric => ({ status: 'ok', value: Math.round(value * 100) / 100, basis });
const insufficient = (reason: string): Metric => ({ status: 'insufficient_data', reason });

/** CAC basis window: the last N complete months. */
export const BASIS_MONTHS = 3;

/** Marketing spend = paid expenses in the marketing cost area (see ledger `areaCond`), per month. */
async function marketingSpendByMonth(db: DbOrTx, org: string, from: string) {
  const rows = await db.execute<{ month: string; v: string }>(sql`
    select date_trunc('month', e.occurred_on)::date::text as month, sum(${signedExpenseUsd})::text as v
      from expenses e
     where e.organization_id = ${org} and ${expenseRowCond} and e.occurred_on >= ${from} and ${areaCond('marketing')}
     group by 1`);
  return new Map(rows.map((r) => [r.month, Number(r.v)]));
}

export async function mrrNow(db: DbOrTx, org: string, today = todayISO()): Promise<Metric> {
  const [subs, rates] = await Promise.all([loadSubscriptions(db, org), latestRates(db, org)]);
  const snap = snapshot(subs.map((s) => toSpan(s, rates)), today);
  if (!snap.customers.size) {
    if (await hasMetraCustomers(db, org)) return ok((await metraNow(db, org, today)).mrr, 'last 30 days');
    return insufficient('No paying subscriptions recorded yet');
  }
  if (snap.unpriced) return insufficient('Some subscriptions use a currency without an exchange rate');
  return ok(snap.mrr);
}

export async function buildSaas(db: Db, org: string, monthsBack: number, today = todayISO()) {
  const first = addMonths(startOfMonth(today), -(monthsBack - 1));
  const months = Array.from({ length: monthsBack }, (_, i) => addMonths(first, i));
  const [subs, rates] = await Promise.all([loadSubscriptions(db, org), latestRates(db, org)]);
  const spans = subs.map((s) => toSpan(s, rates));
  const basisFrom = addMonths(startOfMonth(today), -BASIS_MONTHS);
  const marketing = await marketingSpendByMonth(db, org, basisFrom < first ? basisFrom : first);
  const prepaid = await hasMetraCustomers(db, org);
  const series = (prepaid ? await metraSeries(db, org, months, today) : saasSeries(spans, months, today)).map((m) => ({ ...m, marketingSpend: Math.round((marketing.get(m.month) ?? 0) * 100) / 100 }));

  // Basis = the last N complete months (computed separately so it doesn't depend on the chart range).
  const basisMonths = Array.from({ length: BASIS_MONTHS }, (_, i) => addMonths(basisFrom, i));
  const basis = (prepaid ? await metraSeries(db, org, basisMonths, today) : saasSeries(spans, basisMonths, today)).filter((m) => m.startCustomers > 0 || m.activeCustomers > 0 || m.newCustomers > 0);
  const basisLabel = basis.length ? `last ${basis.length} complete month${basis.length > 1 ? 's' : ''}` : '';

  const snap = snapshot(spans, today);
  const m30 = prepaid ? await metraNow(db, org, today) : null;
  const now = m30 ? { mrr: m30.mrr, customers: { size: m30.paying }, unpriced: 0 } : { mrr: snap.mrr, customers: snap.customers, unpriced: snap.unpriced };
  const current = series.at(-1)!;
  const unpriced = now.unpriced > 0;
  const noSubs = !prepaid && !spans.some((s) => s.paidFrom !== null);

  const mrr: Metric = noSubs ? insufficient('No paying subscriptions recorded yet')
    : unpriced ? insufficient('Some subscriptions use a currency without an exchange rate') : ok(now.mrr, prepaid ? 'last 30 days' : undefined);
  const arpu: Metric = mrr.status !== 'ok' ? mrr : now.customers.size ? ok(now.mrr / now.customers.size) : insufficient('No paying customers right now');

  const churn = averageChurnPct(basis);
  const customerChurn: Metric = churn.value === null ? insufficient('Needs at least one complete month that started with paying customers') : ok(churn.value, basisLabel);
  const startMrr = basis.reduce((t, m) => t + m.startMrr, 0);
  const revenueChurn: Metric = churn.value === null || startMrr <= 0 ? insufficient('Needs at least one complete month that started with MRR')
    : ok((basis.reduce((t, m) => t + m.churnedMrr, 0) / startMrr) * 100, basisLabel);

  const ltvValue = ltv(arpu.status === 'ok' ? arpu.value : null, churn.value);
  const lifetimeValue: Metric = arpu.status !== 'ok' ? arpu
    : churn.value === null ? customerChurn
      : ltvValue === null ? insufficient('No customer has churned yet, so lifetime cannot be estimated') : ok(ltvValue, basisLabel);

  const spend = basis.reduce((t, m) => t + (marketing.get(m.month) ?? 0), 0);
  const acquired = basis.reduce((t, m) => t + m.newCustomers, 0);
  const cac: Metric = !acquired ? insufficient(`No new paying customers in the ${basisLabel || 'last complete months'}`)
    : spend <= 0 ? insufficient('No marketing spend recorded (Marketing department/category or campaign-linked expenses)')
      : ok(spend / acquired, `${basisLabel}: ${acquired} new customer${acquired > 1 ? 's' : ''}`);
  const ltvToCac: Metric = lifetimeValue.status !== 'ok' ? lifetimeValue : cac.status !== 'ok' ? cac : ok(lifetimeValue.value / cac.value);
  const payback: Metric = cac.status !== 'ok' ? cac : arpu.status !== 'ok' ? arpu : arpu.value <= 0 ? insufficient('ARPU is zero') : ok(cac.value / arpu.value);

  const prev = series.filter((m) => !m.partial).at(-1);
  const mrrGrowth: Metric = mrr.status !== 'ok' ? mrr : !prev || prev.mrr <= 0 ? insufficient('No MRR at the end of last month') : ok(((now.mrr - prev.mrr) / prev.mrr) * 100);

  const byProduct = new Map<string, number>();
  for (const s of spans) if (s.mrrUsd !== null && isPayingOn(s, today)) {
    byProduct.set(s.productId ?? '', (byProduct.get(s.productId ?? '') ?? 0) + s.mrrUsd);
  }

  return {
    today, months: monthsBack, model: prepaid ? 'prepaid' as const : 'subscriptions' as const,
    kpis: {
      mrr, arr: mrr.status === 'ok' ? ok(mrr.value * 12) : mrr, mrrGrowth,
      activeCustomers: noSubs ? insufficient('No paying subscriptions recorded yet') : ok(now.customers.size),
      newCustomersThisMonth: ok(current.newCustomers),
      trials: ok(subs.filter((s) => s.status === 'trialing').length),
      arpu, customerChurn, revenueChurn, ltv: lifetimeValue, cac, ltvToCac, paybackMonths: payback,
    },
    series,
    mrrByProduct: [...byProduct.entries()].map(([productId, value]) => ({ productId, value: Math.round(value * 100) / 100 })).sort((a, b) => b.value - a.value),
    basisMonths: basis.length,
  };
}

export default async function saasRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => {
    const q = z.object({ months: z.coerce.number().refine((m) => [6, 12, 24].includes(m), 'Use 6, 12 or 24').default(12) }).parse(req.query);
    return buildSaas(db, req.auth!.organizationId, q.months);
  });
}
