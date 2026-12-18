import { sql } from 'drizzle-orm';
import { addMonths, Decimal, previousPeriod, startOfMonth, type Period } from '@metra/finance-engine';
import type { DbOrTx } from '../../db/client';
import { providerLabel } from '../../integrations/metra-ai/aiCost';

/**
 * How much METRA earns on AI: what customers paid for AI features (CRM AI and AI posts, spent from
 * their METRA balance) against what the AI providers charged for exactly that work (METRA's usage
 * log: OpenRouter for CRM, xAI / Gemini / Perplexity for posts). Both come from METRA's export.
 *
 * Plus platform rent (CRM numbers, bots, channels) and the sum of both: what the product earns.
 *
 * Usage, not top-ups: a top-up of the OpenRouter balance is prepayment; the cost is the tokens used.
 */
export const AI_REVENUE_KINDS = {
  crm: ['crm_ai_daily'],
  posts: ['post_simple', 'post_advanced', 'post_image'],
} as const;
type Part = keyof typeof AI_REVENUE_KINDS;
const PARTS = Object.keys(AI_REVENUE_KINDS) as Part[];
const AI_KINDS: string[] = PARTS.flatMap((p) => [...AI_REVENUE_KINDS[p]]);
/**
 * Platform rent: monthly charges for using the platform itself (a CRM number, a bot, a channel).
 * METRA has no direct cost per item for these, so what customers pay is what we keep (servers and
 * salaries are counted in profit as usual). Boosts are resold (Nakrutochka): their cost is not in
 * METRA's export, so they are shown apart and not added to the total.
 */
export const RENT_KINDS = {
  crmNumbers: ['crm_monthly'],
  bots: ['bot_monthly'],
  channels: ['channel_monthly', 'channel_daily'],
  /** Traffic billing (charged per lead) started 13-Dec-2026; before that Traffic was free. */
  traffic: ['traffic_leads'],
} as const;
type RentPart = keyof typeof RENT_KINDS;
const RENT_PARTS = Object.keys(RENT_KINDS) as RentPart[];
const BOOST_KINDS = ['boost_charge', 'reaction_charge'];
const ALL_KINDS: string[] = [...AI_KINDS, ...RENT_PARTS.flatMap((p) => [...RENT_KINDS[p]]), ...BOOST_KINDS];
/** METRA usage surface → the part it serves. */
const SURFACE_PART: Record<string, Part> = { crm: 'crm', posts: 'posts' };

const D = (v: unknown) => new Decimal(String(v ?? 0));
const money = (d: Decimal) => d.toFixed(2);

export interface AiNumbers { revenue: string; cost: string; net: string; markup: string | null; costMissing: boolean }
function numbers(revenue: Decimal, cost: Decimal): AiNumbers {
  return {
    revenue: money(revenue), cost: money(cost), net: money(revenue.minus(cost)),
    markup: cost.gt(0) && revenue.gt(0) ? revenue.div(cost).toFixed(2) : null,
    // Paid for AI but no provider cost recorded: the export has no cost for those days.
    costMissing: revenue.gt(0) && cost.lte(0),
  };
}

async function load(db: DbOrTx, org: string, from: string, to: string) {
  const [spend, usage] = await Promise.all([
    db.execute<{ m: string; kind: string; usd: string; tx: number }>(sql`
      select to_char(day, 'YYYY-MM') as m, kind, sum(amount_usd)::text as usd, sum(transactions)::int as tx from metra_spend_daily
       where organization_id = ${org} and day between ${from} and ${to}
         and kind in (${sql.join(ALL_KINDS.map((k) => sql`${k}`), sql`, `)}) group by 1, 2`),
    db.execute<{ m: string; surface: string; provider: string; cost: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, surface, coalesce(provider, '') as provider, sum(cost_usd)::text as cost from metra_ai_usage_daily
       where organization_id = ${org} and day between ${from} and ${to} group by 1, 2, 3`),
  ]);
  return { spend: [...spend], usage: [...usage] };
}

function totals(data: Awaited<ReturnType<typeof load>>, month?: string) {
  const sp = data.spend.filter((x) => !month || x.m === month);
  const us = data.usage.filter((x) => !month || x.m === month);
  const parts = Object.fromEntries(PARTS.map((p) => {
    const kinds = AI_REVENUE_KINDS[p] as readonly string[];
    const rev = sp.filter((x) => kinds.includes(x.kind)).reduce((s, x) => s.plus(x.usd), D(0));
    const cost = us.filter((x) => SURFACE_PART[x.surface] === p).reduce((s, x) => s.plus(x.cost), D(0));
    return [p, numbers(rev, cost)];
  })) as Record<Part, AiNumbers>;
  const revenue = sp.filter((x) => AI_KINDS.includes(x.kind)).reduce((s, x) => s.plus(x.usd), D(0));
  const cost = us.reduce((s, x) => s.plus(x.cost), D(0));
  const of = (kinds: readonly string[]) => {
    const rows = sp.filter((x) => kinds.includes(x.kind));
    return { revenue: rows.reduce((s, x) => s.plus(x.usd), D(0)), charges: rows.reduce((s, x) => s + (Number(x.tx) || 0), 0) };
  };
  const rentParts = Object.fromEntries(RENT_PARTS.map((p) => { const r = of(RENT_KINDS[p]); return [p, { revenue: money(r.revenue), charges: r.charges }]; })) as Record<RentPart, { revenue: string; charges: number }>;
  const rentTotal = RENT_PARTS.reduce((s, p) => s.plus(rentParts[p].revenue), D(0));
  const boosts = of(BOOST_KINDS);
  const ai = numbers(revenue, cost);
  return {
    ...ai, parts,
    rent: { revenue: money(rentTotal), charges: RENT_PARTS.reduce((s, p) => s + rentParts[p].charges, 0), parts: rentParts },
    boosts: { revenue: money(boosts.revenue), charges: boosts.charges },
    /** Earned on the product: net on AI + platform rent. */
    product: money(D(ai.net).plus(rentTotal)),
  };
}

export async function buildAiEconomics(db: DbOrTx, org: string, period: Period, today: string) {
  const prev = previousPeriod(period);
  // The last 6 months (this one included), for the trend.
  const trendFrom = addMonths(startOfMonth(today), -5);
  const [cur, before, trend] = await Promise.all([
    load(db, org, period.from, period.to),
    load(db, org, prev.from, prev.to),
    load(db, org, trendFrom, today),
  ]);
  const providers = new Map<string, Decimal>();
  for (const u of cur.usage) {
    const label = providerLabel(u.surface, u.provider);
    providers.set(label, (providers.get(label) ?? D(0)).plus(u.cost));
  }
  const months: string[] = [];
  for (let m = trendFrom; m <= today; m = addMonths(m, 1)) months.push(m.slice(0, 7));
  return {
    period, previousPeriod: prev,
    ...totals(cur),
    previous: totals(before),
    providers: [...providers.entries()].filter(([, c]) => c.gt(0)).sort((a, b) => b[1].cmp(a[1])).map(([provider, c]) => ({ provider, cost: money(c) })),
    months: months.map((month) => ({ month, partial: month === today.slice(0, 7), ...totals(trend, month) })),
  };
}

/** AI money per calendar month (for the financial table). */
export async function aiByMonth(db: DbOrTx, org: string, from: string, to: string) {
  const data = await load(db, org, from, to);
  const ms = new Set([...data.spend.map((x) => x.m), ...data.usage.map((x) => x.m)]);
  return new Map([...ms].map((m) => [m, totals(data, m)]));
}
