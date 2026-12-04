import { sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { Db } from '../../db/client';
import { buildPnl, monthList } from '../reports/statements';

/**
 * METRA AI business analytics: two departments (Content and CRM), their revenue (what customers
 * spend from their METRA balance, per METRA ledger kind), the AI provider cost behind it (METRA's
 * own usage log), the CRM AI markup, paid connections, models, and the monthly profit split.
 *
 * Revenue by department is balance spending (1 coin = 1 USD). The money itself (top-ups) is the
 * P&L revenue from TriBit; the two differ because balances are topped up first and spent later,
 * and because manual balance adjustments are not money (they are excluded here).
 */
export const DEPARTMENT_KINDS = {
  content: ['post_simple', 'post_advanced', 'post_image', 'channel_monthly', 'channel_daily', 'boost_charge'],
  crm: ['crm_ai_daily', 'crm_monthly', 'bot_monthly'],
  /** Manual corrections of balances: not revenue. */
  excluded: ['balance_adjustment', 'adjustment'],
} as const;
export type Department = 'content' | 'crm' | 'other';
/** METRA AI usage surfaces → department. */
const SURFACE_DEPT: Record<string, Department> = { posts: 'content', crm: 'crm' };
/** Target price of CRM AI for customers: provider cost × 3. */
export const CRM_AI_TARGET_MARKUP = 3;

export function departmentOf(kind: string): Department | 'excluded' {
  if ((DEPARTMENT_KINDS.content as readonly string[]).includes(kind)) return 'content';
  if ((DEPARTMENT_KINDS.crm as readonly string[]).includes(kind)) return 'crm';
  if ((DEPARTMENT_KINDS.excluded as readonly string[]).includes(kind)) return 'excluded';
  return 'other';
}

const D = (v: unknown) => new Decimal(String(v ?? 0));
const money = (d: Decimal) => d.toFixed(2);
const lastDay = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y!, mo!, 0)).toISOString().slice(0, 10); };

interface DeptMonth { revenue: string; aiCost: string; margin: string }

export async function buildMetraAnalytics(db: Db, org: string, from: string, to: string) {
  const months = monthList(from, to).map((m) => m.slice(0, 7));
  const start = `${months[0]}-01`, end = lastDay(months.at(-1)!);

  const [spend, ai, aiModels, aiExpenses, bonuses, employees, partners, pnl] = await Promise.all([
    db.execute<{ m: string; kind: string; usd: string; tx: number }>(sql`
      select to_char(day, 'YYYY-MM') as m, kind, sum(amount_usd)::text as usd, sum(transactions)::int as tx
        from metra_spend_daily where organization_id = ${org} and day between ${start} and ${end} group by 1, 2`),
    db.execute<{ m: string; surface: string; cost: string; calls: number | null }>(sql`
      select to_char(day, 'YYYY-MM') as m, surface, sum(cost_usd)::text as cost, sum(calls)::int as calls
        from metra_ai_usage_daily where organization_id = ${org} and day between ${start} and ${end} group by 1, 2`),
    db.execute<{ surface: string; model: string; provider: string; calls: number | null; tokens: string | null; cost: string }>(sql`
      select surface, model, max(provider) as provider, sum(calls)::int as calls, sum(tokens)::text as tokens, sum(cost_usd)::text as cost
        from metra_ai_usage_daily where organization_id = ${org} and day between ${start} and ${end}
       group by surface, model order by surface, sum(calls) desc nulls last`),
    // What the company actually paid for AI (e.g. OpenRouter top-ups), entered as expenses under the "AI" category.
    db.execute<{ m: string; usd: string }>(sql`
      select to_char(e.occurred_on, 'YYYY-MM') as m, sum(case when e.kind = 'refund' then -e.amount_usd else e.amount_usd end)::text as usd
        from expenses e join categories c on c.id = e.category_id
       where e.organization_id = ${org} and e.deleted_at is null and e.status = 'paid' and lower(c.name) = 'ai'
         and e.occurred_on between ${start} and ${end} group by 1`),
    // Bonuses already paid (Team → Bonuses) are added back: the bonus is a share of profit before bonuses.
    db.execute<{ m: string; usd: string }>(sql`
      select to_char(e.occurred_on, 'YYYY-MM') as m, sum(e.amount_usd)::text as usd
        from expenses e join categories s on s.id = e.subcategory_id join categories c on c.id = s.parent_id
       where e.organization_id = ${org} and e.deleted_at is null and e.status = 'paid' and e.kind = 'payment'
         and lower(c.name) = 'team' and lower(s.name) = 'bonuses' and e.occurred_on between ${start} and ${end} group by 1`),
    db.execute<{ id: string; full_name: string; role_title: string | null; pct: string; min_mrr: string | null; start_on: string | null; end_on: string | null }>(sql`
      select id, full_name, role_title, profit_share_percent::text as pct, profit_share_min_mrr::text as min_mrr, start_on::text, end_on::text
        from employees where organization_id = ${org} and deleted_at is null and status = 'active' and profit_share_percent > 0 order by full_name`),
    db.execute<{ id: string; name: string; share: string }>(sql`
      select id, name, share_percent::text as share from partners
       where organization_id = ${org} and deleted_at is null and is_active and share_percent > 0 order by name`),
    buildPnl(db, org, months[0]!, months.at(-1)!),
  ]);

  const pnlRow = (key: string) => pnl.rows.find((r) => r.key === key)?.values ?? [];
  const revenueTotal = pnlRow('revenue:total'), profitRow = pnlRow('profit');
  const byMonth = (rows: Array<{ m: string; usd: string }>) => new Map(rows.map((r) => [r.m, D(r.usd)]));
  const aiPaid = byMonth(aiExpenses as any), bonusPaid = byMonth(bonuses as any);

  // Revenue and paid connections per department and kind.
  const kinds = new Map<string, { kind: string; department: Department | 'excluded'; revenue: Decimal; transactions: number }>();
  const monthRows = months.map((m, i) => {
    const rev: Record<Department, Decimal> = { content: D(0), crm: D(0), other: D(0) };
    let excluded = D(0);
    const connections = { channels: 0, crmAccounts: 0, bots: 0, posts: 0 };
    let crmAiRevenue = D(0);
    for (const s of spend.filter((x) => x.m === m)) {
      const dep = departmentOf(s.kind);
      const k = kinds.get(s.kind) ?? { kind: s.kind, department: dep, revenue: D(0), transactions: 0 };
      k.revenue = k.revenue.plus(s.usd); k.transactions += s.tx; kinds.set(s.kind, k);
      if (dep === 'excluded') excluded = excluded.plus(s.usd); else rev[dep] = rev[dep].plus(s.usd);
      if (s.kind === 'channel_monthly') connections.channels += s.tx;
      if (s.kind === 'crm_monthly') connections.crmAccounts += s.tx;
      if (s.kind === 'bot_monthly') connections.bots += s.tx;
      if (s.kind.startsWith('post_')) connections.posts += s.tx;
      if (s.kind === 'crm_ai_daily') crmAiRevenue = crmAiRevenue.plus(s.usd);
    }
    const cost: Record<Department, Decimal> = { content: D(0), crm: D(0), other: D(0) };
    for (const a of ai.filter((x) => x.m === m)) { const dep = SURFACE_DEPT[a.surface] ?? 'other'; cost[dep] = cost[dep].plus(a.cost); }
    const dept = (d: Department): DeptMonth => ({ revenue: money(rev[d]), aiCost: money(cost[d]), margin: money(rev[d].minus(cost[d])) });
    const aiUsage = cost.content.plus(cost.crm).plus(cost.other);
    return {
      month: m,
      content: dept('content'), crm: dept('crm'), otherRevenue: money(rev.other), excluded: money(excluded),
      aiUsageCost: money(aiUsage),
      aiPaid: money(aiPaid.get(m) ?? D(0)),
      crmAiRevenue: money(crmAiRevenue),
      crmAiMarkup: cost.crm.gt(0) && crmAiRevenue.gt(0) ? crmAiRevenue.div(cost.crm).toFixed(2) : null,
      connections,
      revenue: money(D(revenueTotal[i])),
      netProfit: money(D(profitRow[i])),
    };
  });

  // Profit split: technician bonus (percent of profit before bonuses, once MRR reaches the threshold),
  // then the rest to the owners by their shares. Nothing is paid out automatically.
  const ownersTotal = new Map<string, Decimal>();
  const split = monthRows.map((r) => {
    const mrr = D(r.revenue);
    const paid = bonusPaid.get(r.month) ?? D(0);
    const base = D(r.netProfit).plus(paid);
    const active = employees.filter((e) => (!e.start_on || e.start_on <= lastDay(r.month)) && (!e.end_on || e.end_on >= `${r.month}-01`));
    const bonusRows = active.map((e) => {
      const threshold = e.min_mrr ? D(e.min_mrr) : null;
      const eligible = !threshold || mrr.gte(threshold);
      const amount = eligible && base.gt(0) ? base.times(e.pct).div(100) : D(0);
      return { employeeId: e.id, name: e.full_name, roleTitle: e.role_title, percent: D(e.pct).toFixed(), minMrr: threshold ? money(threshold) : null, eligible, amount: money(amount) };
    });
    const bonusTotal = bonusRows.reduce((s, b) => s.plus(b.amount), D(0));
    const remainder = base.minus(bonusTotal);
    const owners = partners.map((p) => {
      const amount = remainder.gt(0) ? remainder.times(p.share).div(100) : D(0);
      // Losing months reduce what has built up: owners are owed only what is left after covering them.
      ownersTotal.set(p.id, (ownersTotal.get(p.id) ?? D(0)).plus(remainder.times(p.share).div(100)));
      return { partnerId: p.id, name: p.name, share: D(p.share).toFixed(), amount: money(amount) };
    });
    return { month: r.month, netProfit: r.netProfit, bonusesPaid: money(paid), base: money(base), mrr: money(mrr), bonuses: bonusRows, bonusTotal: money(bonusTotal), remainder: money(remainder), owners };
  });

  const sumOf = (f: (r: (typeof monthRows)[number]) => string) => money(monthRows.reduce((s, r) => s.plus(f(r)), D(0)));
  const totalCalls = (surface: string) => aiModels.filter((x) => x.surface === surface).reduce((s, x) => s + (x.calls ?? 0), 0);

  return {
    from: months[0], to: months.at(-1), months: monthRows,
    totals: {
      contentRevenue: sumOf((r) => r.content.revenue), crmRevenue: sumOf((r) => r.crm.revenue),
      contentAiCost: sumOf((r) => r.content.aiCost), crmAiCost: sumOf((r) => r.crm.aiCost),
      aiUsageCost: sumOf((r) => r.aiUsageCost), aiPaid: sumOf((r) => r.aiPaid),
      crmAiRevenue: sumOf((r) => r.crmAiRevenue), revenue: sumOf((r) => r.revenue), netProfit: sumOf((r) => r.netProfit),
      excluded: sumOf((r) => r.excluded),
    },
    crmAiTargetMarkup: CRM_AI_TARGET_MARKUP,
    kinds: [...kinds.values()].sort((a, b) => b.revenue.cmp(a.revenue)).map((k) => ({ ...k, revenue: money(k.revenue) })),
    models: aiModels.map((x) => {
      const total = totalCalls(x.surface);
      return {
        department: SURFACE_DEPT[x.surface] ?? 'other', model: x.model, provider: x.provider || null,
        calls: x.calls, tokens: x.tokens === null ? null : Number(x.tokens), cost: money(D(x.cost)),
        callShare: total && x.calls !== null ? ((x.calls / total) * 100).toFixed(1) : null,
      };
    }),
    split,
    ownersAccumulated: partners.map((p) => ({ partnerId: p.id, name: p.name, share: D(p.share).toFixed(), amount: money(Decimal.max(0, ownersTotal.get(p.id) ?? D(0))) })),
    hasProfitShare: employees.length > 0,
    hasOwners: partners.length > 0,
  };
}
