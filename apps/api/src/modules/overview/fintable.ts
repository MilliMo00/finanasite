import { sql } from 'drizzle-orm';
import { Decimal } from '@metra/finance-engine';
import type { DbOrTx } from '../../db/client';
import { monthList } from '../reports/statements';
import { accountFlowsSql, expenseRowCond, feeUsd, revenueRowCond, signedExpenseUsd, signedRevenueUsd } from '../finance/ledger';
import { latestRates } from '../../lib/fx';
import { aiByMonth } from './aiEconomics';
import { signupsByMonth, trafficByMonth } from '../growth/metrics';

/**
 * METRA's financial table: one column per month since the first record, the rows a prepaid
 * AI SaaS needs and nothing else.
 *
 *   money in   top-ups (TriBit) − TriBit fees = net money in
 *   costs      AI (OpenRouter · Google Cloud · other AI) · salaries · marketing · tech (servers) · other · tests
 *   profit     gross (net in − AI) · net · running total
 *   customers spend on   channels · posts · CRM numbers · bots · AI in CRM · boosts  (METRA balance spending)
 *   users      paying · new · came back · left · ARPU · CRM / Content users per day
 *   AI         what customers paid for AI (CRM AI + AI posts) − what the AI providers charged = earned on AI
 *   where the money is   withdrawn from TriBit · balance of every account at the end of each month (USD, latest rates)
 *
 * Every number comes from records: payments (TriBit), expenses, and METRA's export.
 */
const GROUP_SQL = sql.raw(`case
  when lower(s.name) = 'banking fees' then 'fees'
  when lower(c.name) = 'ai' and (lower(s.name) = 'openrouter' or e.external_id like 'ai-usage:openrouter:%' or lower(v.name) = 'openrouter') then 'openrouter'
  when lower(c.name) = 'ai' and (lower(s.name) = 'google cloud' or lower(v.name) in ('google gemini', 'google cloud')) then 'google'
  when lower(c.name) = 'ai' then 'aiOther'
  when lower(c.name) = 'team' or lower(d.name) = 'team' then 'salaries'
  when lower(c.name) = 'marketing' or lower(d.name) = 'marketing' then 'marketing'
  when lower(c.name) in ('infrastructure', 'software') or lower(d.name) = 'infrastructure' then 'tech'
  when lower(c.name) = 'tests' then 'tests'
  else 'other' end`);
type Group = 'fees' | 'openrouter' | 'google' | 'aiOther' | 'salaries' | 'marketing' | 'tech' | 'tests' | 'other';

const SPEND: Record<string, string[]> = {
  channels: ['channel_monthly', 'channel_daily'],
  posts: ['post_simple', 'post_advanced', 'post_image'],
  crmNumbers: ['crm_monthly'],
  bots: ['bot_monthly'],
  crmAi: ['crm_ai_daily'],
  boosts: ['boost_charge', 'reaction_charge'],
  traffic: ['traffic_leads'],
};
const POST_KINDS = SPEND.posts!;
const D = (v: unknown) => new Decimal(String(v ?? 0));
const money = (d: Decimal) => d.toFixed(2);

export async function buildFinTable(db: DbOrTx, org: string, today = new Date().toISOString().slice(0, 10)) {
  const [rev, exp, spend, tops, daily, crmCost] = await Promise.all([
    db.execute<{ m: string; revenue: string; fees: string }>(sql`
      select to_char(p.occurred_on, 'YYYY-MM') as m, sum(${signedRevenueUsd})::text as revenue, sum(${feeUsd})::text as fees
        from payments p where p.organization_id = ${org} and ${revenueRowCond} group by 1`),
    db.execute<{ m: string; g: Group; v: string }>(sql`
      select to_char(e.occurred_on, 'YYYY-MM') as m, ${GROUP_SQL} as g, sum(${signedExpenseUsd})::text as v
        from expenses e left join categories c on c.id = e.category_id left join categories s on s.id = e.subcategory_id
        left join departments d on d.id = e.department_id left join vendors v on v.id = e.vendor_id
       where e.organization_id = ${org} and ${expenseRowCond} group by 1, 2`),
    db.execute<{ m: string; kind: string; usd: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, kind, sum(amount_usd)::text as usd from metra_spend_daily where organization_id = ${org} group by 1, 2`),
    db.execute<{ u: string; m: string; usd: string }>(sql`
      select metra_user_id as u, to_char(occurred_at, 'YYYY-MM') as m, sum(amount_usd)::text as usd from metra_topups where organization_id = ${org} group by 1, 2`),
    // Users per day: CRM = charged for CRM AI that day; Content = the largest post kind that day.
    db.execute<{ m: string; crm: string; content: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, avg(crm)::text as crm, avg(content)::text as content from (
        select day, coalesce(max(users) filter (where kind = 'crm_ai_daily'), 0) as crm,
               coalesce(max(users) filter (where kind in (${sql.join(POST_KINDS.map((k) => sql`${k}`), sql`, `)})), 0) as content
          from metra_spend_daily where organization_id = ${org} and day < ${today} group by day) x group by 1`),
    db.execute<{ m: string; cost: string }>(sql`
      select to_char(day, 'YYYY-MM') as m, sum(cost_usd)::text as cost from metra_ai_usage_daily where organization_id = ${org} and surface = 'crm' group by 1`),
  ]);

  const [aiMonths, signupMonths, trafficMonths] = await Promise.all([aiByMonth(db, org, '1900-01-01', today), signupsByMonth(db, org), trafficByMonth(db, org)]);
  const keys = [...new Set([...rev.map((r) => r.m), ...exp.map((r) => r.m), ...tops.map((r) => r.m), ...signupMonths.keys(), ...trafficMonths.keys()])].sort();
  if (!keys.length) return { months: [], totals: null };
  const now = today.slice(0, 7);
  const months = monthList(keys[0]!, keys.at(-1)! > now ? keys.at(-1)! : now).map((m) => m.slice(0, 7));

  const payersBy = new Map<string, Set<string>>();
  const firstMonth = new Map<string, string>();
  for (const t of tops) {
    (payersBy.get(t.m) ?? payersBy.set(t.m, new Set()).get(t.m)!).add(t.u);
    if (!firstMonth.has(t.u) || t.m < firstMonth.get(t.u)!) firstMonth.set(t.u, t.m);
  }
  const seenBefore = new Set<string>();
  let cumulative = D(0);

  const rows = months.map((m, i) => {
    const r = rev.find((x) => x.m === m);
    const g = (k: Group) => exp.filter((x) => x.m === m && x.g === k).reduce((s, x) => s.plus(x.v), D(0));
    const revenue = D(r?.revenue), fees = D(r?.fees).plus(g('fees'));
    const netIn = revenue.minus(fees);
    const ai = g('openrouter').plus(g('google')).plus(g('aiOther'));
    const c = { ai, openrouter: g('openrouter'), google: g('google'), aiOther: g('aiOther'), salaries: g('salaries'), marketing: g('marketing'), tech: g('tech'), other: g('other'), tests: g('tests') };
    const costs = ai.plus(c.salaries).plus(c.marketing).plus(c.tech).plus(c.other).plus(c.tests);
    const gross = netIn.minus(ai);
    const net = netIn.minus(costs);
    cumulative = cumulative.plus(net);

    const sp = (kinds: string[]) => spend.filter((x) => x.m === m && kinds.includes(x.kind)).reduce((s, x) => s.plus(x.usd), D(0));
    const spending = Object.fromEntries(Object.entries(SPEND).map(([k, kinds]) => [k, money(sp(kinds))]));

    const payers = payersBy.get(m) ?? new Set<string>();
    const prev = i > 0 ? payersBy.get(months[i - 1]!) ?? new Set<string>() : new Set<string>();
    let newUsers = 0, returned = 0;
    for (const u of payers) {
      if (firstMonth.get(u) === m) newUsers++;
      else if (!prev.has(u) && seenBefore.has(u)) returned++;
    }
    const partial = m === now;
    const left = partial ? null : [...prev].filter((u) => !payers.has(u)).length;
    for (const u of payers) seenBefore.add(u);

    const dd = daily.find((x) => x.m === m);
    const crmAiPaid = sp(SPEND.crmAi!), crmAiCost = D(crmCost.find((x) => x.m === m)?.cost);
    return {
      month: m, partial,
      revenue: money(revenue), fees: money(fees), netIn: money(netIn),
      ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, money(v)])) as Record<keyof typeof c, string>,
      costs: money(costs), gross: money(gross), net: money(net), cumulative: money(cumulative),
      grossMarginPct: revenue.gt(0) ? gross.div(revenue).times(100).toFixed(1) : null,
      netMarginPct: revenue.gt(0) ? net.div(revenue).times(100).toFixed(1) : null,
      spending,
      payers: payers.size, newUsers, returned, left,
      arpu: payers.size ? money(revenue.div(payers.size)) : null,
      crmUsersPerDay: dd ? Number(D(dd.crm).toFixed(1)) : 0,
      contentUsersPerDay: dd ? Number(D(dd.content).toFixed(1)) : 0,
      crmAiPaid: money(crmAiPaid), crmAiCost: money(crmAiCost), crmAiEarned: money(crmAiPaid.minus(crmAiCost)),
      crmAiMarkup: crmAiCost.gt(0) && crmAiPaid.gt(0) ? crmAiPaid.div(crmAiCost).toFixed(2) : null,
      // Earnings on AI: customers paid for CRM AI + AI posts − what the providers charged for that work.
      aiPaid: aiMonths.get(m)?.revenue ?? '0.00', aiUsage: aiMonths.get(m)?.cost ?? '0.00', aiEarned: aiMonths.get(m)?.net ?? '0.00',
      aiMarkup: aiMonths.get(m)?.markup ?? null,
      postsAiPaid: aiMonths.get(m)?.parts.posts.revenue ?? '0.00', postsAiCost: aiMonths.get(m)?.parts.posts.cost ?? '0.00',
      postsAiEarned: aiMonths.get(m)?.parts.posts.net ?? '0.00',
      rent: aiMonths.get(m)?.rent.revenue ?? '0.00', rentCharges: aiMonths.get(m)?.rent.charges ?? 0,
      product: aiMonths.get(m)?.product ?? '0.00',
      // Sign-ups by registration month (METRA): how many, how many of them topped up, still active now.
      signups: signupMonths.get(m)?.signups ?? null,
      signupsDeposited: signupMonths.get(m)?.deposited ?? null,
      signupConversionPct: signupMonths.get(m)?.conversionPct ?? null,
      signupsActive: signupMonths.has(m) ? signupMonths.get(m)!.activeDeposited + signupMonths.get(m)!.activeWithoutDeposit : null,
      // The teams' traffic through METRA (their clicks, joins, conversions and revenue).
      trafficClicks: trafficMonths.get(m)?.clicks ?? null,
      trafficSubscriptions: trafficMonths.get(m)?.netSubscriptions ?? null,
      trafficRegistrations: trafficMonths.get(m)?.registrations ?? null,
      trafficFirstDeposits: trafficMonths.get(m)?.firstDeposits ?? null,
      trafficTeamRevenue: trafficMonths.get(m)?.teamRevenue ?? null,
      trafficEarned: money(sp(SPEND.traffic!)),
    };
  });

  // ---- Where the money is: withdrawals from TriBit and month-end balances -----------------
  const rates = await latestRates(db, org);
  const usd = (amount: string | Decimal, currency: string) => { const r = rates.get(currency); return r ? D(amount).times(r) : null; };
  const accounts = await db.execute<{ id: string; name: string; type: string; currency: string; institution: string | null; opening: string; opening_date: string | null }>(sql`
    select id, name, type, currency, institution, opening_balance::text as opening, opening_balance_date::text as opening_date
      from financial_accounts where organization_id = ${org} and deleted_at is null and is_active order by name`);
  const isTriBit = (a: { institution: string | null; type: string }) => a.institution === 'TriBit' && a.type === 'payment_provider';
  const tribitIds = new Set(accounts.filter(isTriBit).map((a) => a.id));
  const flows = await db.execute<{ account_id: string; m: string; amt: string }>(sql`
    with flows as (${accountFlowsSql(org)})
    select f.account_id, to_char(f.occurred_on, 'YYYY-MM') as m, sum(f.amt)::text as amt
      from flows f join financial_accounts a on a.id = f.account_id
     where a.opening_balance_date is null or f.occurred_on >= a.opening_balance_date group by 1, 2`);
  const transfers = await db.execute<{ m: string; from_id: string; to_id: string; received: string; to_currency: string }>(sql`
    select to_char(t.occurred_on, 'YYYY-MM') as m, t.from_account_id as from_id, t.to_account_id as to_id, t.amount_received::text as received, a.currency as to_currency
      from transfers t join financial_accounts a on a.id = t.to_account_id where t.organization_id = ${org} and t.deleted_at is null`);
  const withdrawals = months.map((m) => transfers.filter((t) => t.m === m && tribitIds.has(t.from_id) && !tribitIds.has(t.to_id))
    .reduce((s, t) => s.plus(usd(t.received, t.to_currency) ?? 0), D(0)));
  const balanceAt = (a: (typeof accounts)[number], m: string) => {
    if (a.opening_date && a.opening_date.slice(0, 7) > m) return null;
    const native = flows.filter((f) => f.account_id === a.id && f.m <= m).reduce((s, f) => s.plus(f.amt), D(a.opening));
    return usd(native, a.currency);
  };
  const tribit = accounts.filter(isTriBit);
  const balanceRows = [
    ...(tribit.length ? [{ key: 'tribit', name: 'TriBit', values: months.map((m) => {
      const vs = tribit.map((a) => balanceAt(a, m));
      return vs.every((v) => v === null) ? null : money(vs.reduce<Decimal>((s, v) => s.plus(v ?? 0), D(0)));
    }) }] : []),
    ...accounts.filter((a) => !isTriBit(a)).map((a) => ({ key: a.id, name: a.name, values: months.map((m) => { const v = balanceAt(a, m); return v === null ? null : money(v); }) })),
  ];
  rows.forEach((r, i) => { (r as typeof r & { withdrawn: string }).withdrawn = money(withdrawals[i]!); });

  const sum = (f: (r: (typeof rows)[number]) => string) => money(rows.reduce((s, r) => s.plus(f(r)), D(0)));
  const moneyKeys = ['revenue', 'fees', 'netIn', 'ai', 'openrouter', 'google', 'aiOther', 'salaries', 'marketing', 'tech', 'other', 'tests', 'costs', 'gross', 'net', 'crmAiPaid', 'crmAiCost', 'crmAiEarned', 'aiPaid', 'aiUsage', 'aiEarned', 'postsAiPaid', 'postsAiCost', 'postsAiEarned', 'rent', 'product', 'trafficEarned'] as const;
  const totals = Object.fromEntries(moneyKeys.map((k) => [k, sum((r) => r[k])])) as Record<(typeof moneyKeys)[number], string>;
  const revenue = D(totals.revenue);
  return {
    months: rows as Array<(typeof rows)[number] & { withdrawn: string }>,
    balances: balanceRows,
    totals: {
      withdrawn: money(withdrawals.reduce((s, v) => s.plus(v), D(0))),
      ...totals,
      spending: Object.fromEntries(Object.keys(SPEND).map((k) => [k, sum((r) => r.spending[k]!)])),
      users: firstMonth.size,
      ...(() => {
        const sg = [...signupMonths.values()], tr = [...trafficMonths.values()];
        const signups = sg.reduce((a, x) => a + x.signups, 0), deposited = sg.reduce((a, x) => a + x.deposited, 0);
        return {
          signups: sg.length ? signups : null, signupsDeposited: sg.length ? deposited : null,
          signupConversionPct: signups ? ((deposited / signups) * 100).toFixed(1) : null,
          signupsActive: sg.length ? sg.reduce((a, x) => a + x.activeDeposited + x.activeWithoutDeposit, 0) : null,
          trafficClicks: tr.length ? tr.reduce((a, x) => a + x.clicks, 0) : null,
          trafficSubscriptions: tr.length ? tr.reduce((a, x) => a + x.netSubscriptions, 0) : null,
          trafficRegistrations: tr.length ? tr.reduce((a, x) => a + x.registrations, 0) : null,
          trafficFirstDeposits: tr.length ? tr.reduce((a, x) => a + x.firstDeposits, 0) : null,
          trafficTeamRevenue: tr.length ? money(tr.reduce((a, x) => a.plus(x.teamRevenue), D(0))) : null,
        };
      })(),
      grossMarginPct: revenue.gt(0) ? D(totals.gross).div(revenue).times(100).toFixed(1) : null,
      netMarginPct: revenue.gt(0) ? D(totals.net).div(revenue).times(100).toFixed(1) : null,
      crmAiMarkup: D(totals.crmAiCost).gt(0) && D(totals.crmAiPaid).gt(0) ? D(totals.crmAiPaid).div(totals.crmAiCost).toFixed(2) : null,
      arpu: firstMonth.size ? money(revenue.div(firstMonth.size)) : null,
      aiMarkup: D(totals.aiUsage).gt(0) && D(totals.aiPaid).gt(0) ? D(totals.aiPaid).div(totals.aiUsage).toFixed(2) : null,
    },
  };
}
