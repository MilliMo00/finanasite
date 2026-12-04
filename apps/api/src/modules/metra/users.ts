import { sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { DbOrTx } from '../../db/client';
import { DEPARTMENT_KINDS } from './analytics';

/**
 * METRA users, from what METRA's export holds:
 *  - each top-up with its METRA user (metra_topups) → total / active / returning users, the user list;
 *  - per day and ledger kind, how many distinct users were charged (metra_spend_daily.users) →
 *    how many people use CRM and Content each day, and the paid connections;
 *  - AI calls per model (metra_ai_usage_daily) → models per department.
 *
 * METRA reports users per day and kind only, so a user can't be followed across kinds or days:
 * "Content users per day" is the largest count among the content kinds that day (a lower bound),
 * and which model each user runs is not in the export.
 */
const ACTIVE_DAYS = 30;
const SLEEPING_DAYS = 60;
const DAY = 86_400_000;
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const list = (xs: readonly string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);

export type UserStatus = 'active' | 'sleeping' | 'lost';

export async function buildMetraUsers(db: DbOrTx, org: string, today = new Date().toISOString().slice(0, 10)) {
  const yesterday = addDays(today, -1);
  const from30 = addDays(today, -(ACTIVE_DAYS - 1));
  const from60 = addDays(today, -59);
  const postKinds = DEPARTMENT_KINDS.content.filter((k) => k.startsWith('post_'));

  const [users, daily, connections, models] = await Promise.all([
    db.execute<{ u: string; email: string | null; first: string; last: string; n: number; months: number; paid: string; paid30: string }>(sql`
      select metra_user_id as u, max(email) as email, min(occurred_at)::date::text as first, max(occurred_at)::date::text as last,
             count(*)::int as n, count(distinct date_trunc('month', occurred_at))::int as months, sum(amount_usd)::text as paid,
             coalesce(sum(amount_usd) filter (where occurred_at::date >= ${from30}), 0)::text as paid30
        from metra_topups where organization_id = ${org} group by 1 order by max(occurred_at) desc`),
    db.execute<{ day: string; crm: number; content: number }>(sql`
      select day::text, coalesce(max(users) filter (where kind = 'crm_ai_daily'), 0)::int as crm,
             coalesce(max(users) filter (where kind in (${list(postKinds)})), 0)::int as content
        from metra_spend_daily where organization_id = ${org} and day between ${from60} and ${today} group by day order by day`),
    // A monthly charge in the last 30 days = a connection that is paid for now; a daily one counts on its busiest day.
    db.execute<{ kind: string; tx: number; maxTx: number; usd: string }>(sql`
      select kind, sum(transactions)::int as tx, max(transactions)::int as "maxTx", sum(amount_usd)::text as usd
        from metra_spend_daily where organization_id = ${org} and day between ${from30} and ${today} group by kind`),
    db.execute<{ surface: string; provider: string; model: string; calls: number | null; cost: string; days: number; last: string }>(sql`
      select surface, max(provider) as provider, model, sum(calls)::int as calls, sum(cost_usd)::text as cost,
             count(distinct day)::int as days, max(day)::text as last
        from metra_ai_usage_daily where organization_id = ${org} and day between ${from30} and ${today}
       group by surface, model order by surface, sum(cost_usd) desc`),
  ]);

  const statusOf = (last: string): UserStatus => {
    const d = daysBetween(last, today);
    return d < ACTIVE_DAYS ? 'active' : d < SLEEPING_DAYS ? 'sleeping' : 'lost';
  };
  const items = users.map((r) => ({
    id: r.u, email: r.email, firstOn: r.first, lastOn: r.last, topups: r.n, months: r.months,
    paid: new Decimal(r.paid).toFixed(2), paid30: new Decimal(r.paid30).toFixed(2),
    status: statusOf(r.last), returning: r.months > 1,
  }));
  const count = (f: (x: (typeof items)[number]) => boolean) => items.filter(f).length;

  const byDay = new Map(daily.map((d) => [d.day, d]));
  const days = Array.from({ length: 60 }, (_, i) => addDays(from60, i)).map((day) => ({
    day, crm: byDay.get(day)?.crm ?? 0, content: byDay.get(day)?.content ?? 0, partial: day === today,
  }));
  const last7 = days.filter((d) => d.day >= addDays(today, -7) && d.day < today);
  const avg = (k: 'crm' | 'content') => last7.length ? Math.round((last7.reduce((s, d) => s + d[k], 0) / last7.length) * 10) / 10 : 0;
  const max30 = (k: 'crm' | 'content') => Math.max(0, ...days.filter((d) => d.day >= from30).map((d) => d[k]));

  const conn = (kinds: string[]) => connections.filter((c) => kinds.includes(c.kind));
  const tx = (kinds: string[]) => conn(kinds).reduce((s, c) => s + c.tx, 0);
  const usd = (kinds: string[]) => conn(kinds).reduce((s, c) => s.plus(c.usd), new Decimal(0)).toFixed(2);

  const modelRows = (surface: string) => {
    const rows = models.filter((m) => m.surface === surface);
    const total = rows.reduce((s, m) => s.plus(m.cost), new Decimal(0));
    return rows.map((m) => ({
      model: m.model, provider: m.provider || null, calls: m.calls, cost: new Decimal(m.cost).toFixed(2), days: m.days, lastOn: m.last,
      costShare: total.gt(0) ? new Decimal(m.cost).div(total).times(100).toFixed(1) : null,
    }));
  };

  return {
    today, activeDays: ACTIVE_DAYS,
    totals: {
      total: items.length,
      active: count((x) => x.status === 'active'),
      sleeping: count((x) => x.status === 'sleeping'),
      lost: count((x) => x.status === 'lost'),
      returning: count((x) => x.returning),
      repeatBuyers: count((x) => x.topups > 1),
      newLast30: count((x) => x.firstOn >= from30),
      returnedLast30: count((x) => x.firstOn < from30 && x.status === 'active'),
    },
    departments: {
      crm: {
        usersYesterday: byDay.get(yesterday)?.crm ?? 0, usersAvg7: avg('crm'), usersMax30: max30('crm'),
        connections: { crmAccounts: tx(['crm_monthly']), bots: tx(['bot_monthly']) },
        revenue30: usd([...DEPARTMENT_KINDS.crm]),
      },
      content: {
        usersYesterday: byDay.get(yesterday)?.content ?? 0, usersAvg7: avg('content'), usersMax30: max30('content'),
        connections: { channels: tx(['channel_monthly']) + (conn(['channel_daily'])[0]?.maxTx ?? 0), posts: tx(postKinds) },
        revenue30: usd([...DEPARTMENT_KINDS.content]),
      },
    },
    daily: days,
    models: { crm: modelRows('crm'), content: modelRows('posts') },
    users: items,
  };
}
