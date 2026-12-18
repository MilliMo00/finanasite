import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Decimal, PERIOD_PRESETS, previousPeriod, resolvePeriod, todayISO, type Period } from '@metra/finance-engine';
import { isoDate } from '@metra/shared';
import type { Db, DbOrTx } from '../../db/client';
import { badRequest } from '../../lib/errors';
import { RENT_KINDS } from '../overview/aiEconomics';

/**
 * Growth metrics from METRA's export (signups_daily, traffic_daily):
 *
 *  Sign-ups   registered → ever topped up (conversion) → still active now (a real debit in the last
 *             30 days), with and without a top-up. Counted by registration day, so "topped up" for a
 *             recent cohort is still growing; METRA computes it at the moment of the sync.
 *  Traffic    the customers' (teams') own traffic through METRA: clicks → channel joins → their
 *             registrations → first deposits → redeposits, with the teams' revenue. That revenue is
 *             theirs; what METRA earns from it is the per-lead charge (traffic_leads).
 *
 * Traffic billing started on TRAFFIC_BILLING_FROM; before that the Traffic section was free, so
 * traffic is counted from that day only.
 */
export const TRAFFIC_BILLING_FROM = '2026-12-13';
const D = (v: unknown) => new Decimal(String(v ?? 0));
const money = (d: Decimal) => d.toFixed(2);
/** a ÷ b as a percent with one decimal, null when b is 0. */
const pct = (a: number | Decimal, b: number | Decimal) => (D(b).gt(0) ? D(a).div(D(b)).times(100).toFixed(1) : null);

const SIGNUP_COLS = sql`coalesce(sum(signups), 0)::int as signups, coalesce(sum(deposited), 0)::int as deposited,
  coalesce(sum(active_deposited), 0)::int as active_deposited, coalesce(sum(active_without_deposit), 0)::int as active_without`;
const TRAFFIC_COLS = sql`coalesce(sum(clicks), 0)::int as clicks, coalesce(sum(subscriptions), 0)::int as subscriptions,
  coalesce(sum(unsubscribes), 0)::int as unsubscribes, coalesce(sum(bot_starts), 0)::int as bot_starts,
  coalesce(sum(registrations), 0)::int as registrations, coalesce(sum(first_deposits), 0)::int as first_deposits,
  coalesce(sum(redeposits), 0)::int as redeposits, coalesce(sum(fd_revenue_usd), 0)::text as fd_revenue, coalesce(sum(rd_revenue_usd), 0)::text as rd_revenue`;

type SignupRow = { signups: number; deposited: number; active_deposited: number; active_without: number };
type TrafficRow = {
  clicks: number; subscriptions: number; unsubscribes: number; bot_starts: number;
  registrations: number; first_deposits: number; redeposits: number; fd_revenue: string; rd_revenue: string;
};

function signupNumbers(r: SignupRow) {
  return {
    signups: r.signups, deposited: r.deposited, activeDeposited: r.active_deposited, activeWithoutDeposit: r.active_without,
    /** Share of the sign-ups who ever topped up. */
    conversionPct: pct(r.deposited, r.signups),
    /** Share of the sign-ups still using METRA (with or without a top-up). */
    activePct: pct(r.active_deposited + r.active_without, r.signups),
    /** Of those who topped up, share still active. */
    retainedPct: pct(r.active_deposited, r.deposited),
  };
}

function trafficNumbers(r: TrafficRow) {
  const fd = D(r.fd_revenue), rd = D(r.rd_revenue);
  return {
    clicks: r.clicks, subscriptions: r.subscriptions, unsubscribes: r.unsubscribes, netSubscriptions: r.subscriptions - r.unsubscribes,
    botStarts: r.bot_starts, registrations: r.registrations, firstDeposits: r.first_deposits, redeposits: r.redeposits,
    fdRevenue: money(fd), rdRevenue: money(rd), teamRevenue: money(fd.plus(rd)),
    rates: {
      subscribePerClickPct: pct(r.subscriptions, r.clicks),
      unsubscribePct: pct(r.unsubscribes, r.subscriptions),
      fdPerRegistrationPct: pct(r.first_deposits, r.registrations),
      redepositsPerFd: r.first_deposits > 0 ? (r.redeposits / r.first_deposits).toFixed(2) : null,
      revenuePerFd: r.first_deposits > 0 ? money(fd.plus(rd).div(r.first_deposits)) : null,
    },
  };
}

const TRAFFIC_KINDS: string[] = [...RENT_KINDS.traffic];
const kindList = (ks: string[]) => sql.join(ks.map((k) => sql`${k}`), sql`, `);
/** Traffic rows count only once Traffic was billed. */
const billed = sql.raw(`day >= '${TRAFFIC_BILLING_FROM}'`);

async function signupsIn(db: DbOrTx, org: string, p: Period) {
  const [r] = await db.execute<SignupRow>(sql`select ${SIGNUP_COLS} from metra_signups_daily where organization_id = ${org} and day between ${p.from} and ${p.to}`);
  return signupNumbers(r!);
}
async function trafficIn(db: DbOrTx, org: string, p: Period) {
  const [r] = await db.execute<TrafficRow>(sql`select ${TRAFFIC_COLS} from metra_traffic_daily where organization_id = ${org} and ${billed} and day between ${p.from} and ${p.to}`);
  return trafficNumbers(r!);
}
/** What METRA earned on Traffic in a period: the per-lead charges. */
async function trafficEarnedIn(db: DbOrTx, org: string, p: Period) {
  const [r] = await db.execute<{ usd: string; charges: number | null; users: number | null }>(sql`
    select coalesce(sum(amount_usd), 0)::text as usd, sum(transactions)::int as charges, max(users)::int as users
      from metra_spend_daily where organization_id = ${org} and kind in (${kindList(TRAFFIC_KINDS)}) and day between ${p.from} and ${p.to}`);
  return { total: money(D(r!.usd)), charges: r!.charges ?? 0, payingUsersMax: r!.users ?? 0 };
}

/** New paying users in a period: their first-ever METRA top-up falls in it (any registration date). */
async function firstPaymentsIn(db: DbOrTx, org: string, p: Period) {
  const [r] = await db.execute<{ n: number; usd: string }>(sql`
    select count(*)::int as n, coalesce(sum(first_usd), 0)::text as usd from (
      select metra_user_id, min(occurred_at) as first_at,
             (array_agg(amount_usd order by occurred_at))[1] as first_usd
        from metra_topups where organization_id = ${org} group by 1) f
     where (f.first_at at time zone 'UTC')::date between ${p.from} and ${p.to}`);
  return { users: r!.n, firstTopups: money(D(r!.usd)) };
}

export async function buildMetrics(db: DbOrTx, org: string, period: Period, today: string) {
  const prev = previousPeriod(period);
  const [avail, sCur, sPrev, tCur, tPrev, rCur, rPrev, fCur, fPrev, sDaily, tDaily, cohorts, tMonths, rentMonths] = await Promise.all([
    db.execute<{ s_min: string | null; s_max: string | null; t_min: string | null; t_max: string | null; s_updated: string | null }>(sql`
      select (select min(day)::text from metra_signups_daily where organization_id = ${org}) as s_min,
             (select max(day)::text from metra_signups_daily where organization_id = ${org}) as s_max,
             (select min(day)::text from metra_traffic_daily where organization_id = ${org} and ${billed}) as t_min,
             (select max(day)::text from metra_traffic_daily where organization_id = ${org} and ${billed}) as t_max,
             (select min(updated_at)::text from metra_signups_daily where organization_id = ${org}) as s_updated`),
    signupsIn(db, org, period), signupsIn(db, org, prev),
    trafficIn(db, org, period), trafficIn(db, org, prev),
    trafficEarnedIn(db, org, period), trafficEarnedIn(db, org, prev),
    firstPaymentsIn(db, org, period), firstPaymentsIn(db, org, prev),
    db.execute<{ day: string; signups: number; deposited: number }>(sql`
      select day::text, signups, deposited from metra_signups_daily where organization_id = ${org} and day between ${period.from} and ${period.to} order by day`),
    db.execute<{ day: string; clicks: number; subscriptions: number; registrations: number; first_deposits: number }>(sql`
      select day::text, clicks, subscriptions, registrations, first_deposits from metra_traffic_daily
       where organization_id = ${org} and ${billed} and day between ${period.from} and ${period.to} order by day`),
    db.execute<SignupRow & { m: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, ${SIGNUP_COLS} from metra_signups_daily where organization_id = ${org} group by 1 order by 1`),
    db.execute<TrafficRow & { m: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, ${TRAFFIC_COLS} from metra_traffic_daily where organization_id = ${org} and ${billed} group by 1 order by 1`),
    db.execute<{ m: string; usd: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, sum(amount_usd)::text as usd from metra_spend_daily
       where organization_id = ${org} and kind in (${kindList(TRAFFIC_KINDS)}) group by 1`),
  ]);
  const a = avail[0]!;
  const thisMonth = today.slice(0, 7);
  return {
    period, previousPeriod: prev, today,
    available: {
      signups: !!a.s_min, signupsFrom: a.s_min, signupsTo: a.s_max, signupsCheckedAt: a.s_updated,
      traffic: !!a.t_min, trafficFrom: a.t_min, trafficTo: a.t_max, trafficBillingFrom: TRAFFIC_BILLING_FROM,
    },
    signups: {
      current: sCur, previous: sPrev,
      firstPayments: { current: fCur, previous: fPrev },
      daily: sDaily.map((r) => ({ day: r.day, signups: r.signups, deposited: r.deposited })),
      /** By registration month: how each month's sign-ups converted and how many are still here. */
      cohorts: cohorts.map((r) => ({ month: r.m, partial: r.m === thisMonth, ...signupNumbers(r) })),
    },
    traffic: {
      current: tCur, previous: tPrev,
      metraEarns: { current: rCur, previous: rPrev },
      daily: tDaily.map((r) => ({ day: r.day, clicks: r.clicks, subscriptions: r.subscriptions, registrations: r.registrations, firstDeposits: r.first_deposits })),
      byMonth: tMonths.map((r) => ({ month: r.m, partial: r.m === thisMonth, ...trafficNumbers(r), metraEarned: money(D(rentMonths.find((x) => x.m === r.m)?.usd)) })),
    },
  };
}

/** Monthly sign-up cohorts for the financial table and the assistant. */
export async function signupsByMonth(db: DbOrTx, org: string) {
  const rows = await db.execute<SignupRow & { m: string }>(sql`
    select to_char(day, 'YYYY-MM') as m, ${SIGNUP_COLS} from metra_signups_daily where organization_id = ${org} group by 1`);
  return new Map(rows.map((r) => [r.m, signupNumbers(r)]));
}
/** Monthly traffic totals for the financial table and the assistant. */
export async function trafficByMonth(db: DbOrTx, org: string) {
  const rows = await db.execute<TrafficRow & { m: string }>(sql`
    select to_char(day, 'YYYY-MM') as m, ${TRAFFIC_COLS} from metra_traffic_daily where organization_id = ${org} and ${billed} group by 1`);
  return new Map(rows.map((r) => [r.m, trafficNumbers(r)]));
}

export default async function metricsRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);
  app.get('/', async (req) => {
    const q = z.object({ preset: z.enum(PERIOD_PRESETS).default('month'), from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
    const today = todayISO();
    let period: Period;
    try {
      period = resolvePeriod(q.preset, today, { from: q.from, to: q.to });
    } catch {
      throw badRequest('Choose a valid custom period (from must be before to)');
    }
    return buildMetrics(db, req.auth!.organizationId, period, today);
  });
}
