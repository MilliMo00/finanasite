import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router';
import { Alert, Badge, Card, CardHeader, KpiCard, PageLoader, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { BarList } from '@/components/charts/BarList';
import { axisDate } from '@/components/charts/TrendCharts';
import { AXIS_TEXT, GRID } from '@/components/charts/theme';
import { OpenRouterCard } from './OpenRouterCard';
import { Segmented } from '@/components/Segmented';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

type Dept = 'content' | 'crm';
interface DeptMonth { revenue: string; aiCost: string; margin: string }
interface MonthRow {
  month: string; content: DeptMonth; crm: DeptMonth; otherRevenue: string; excluded: string;
  aiUsageCost: string; aiPaid: string; crmAiRevenue: string; crmAiMarkup: string | null;
  connections: { channels: number; crmAccounts: number; bots: number; posts: number };
  revenue: string; netProfit: string;
}
interface SplitRow {
  month: string; netProfit: string; bonusesPaid: string; base: string; mrr: string; bonusTotal: string; remainder: string;
  bonuses: Array<{ employeeId: string; name: string; roleTitle: string | null; percent: string; minMrr: string | null; eligible: boolean; amount: string }>;
  owners: Array<{ partnerId: string; name: string; share: string; amount: string }>;
}
export interface Analytics {
  from: string; to: string; months: MonthRow[];
  totals: Record<'contentRevenue' | 'crmRevenue' | 'contentAiCost' | 'crmAiCost' | 'aiUsageCost' | 'aiPaid' | 'crmAiRevenue' | 'revenue' | 'netProfit' | 'excluded', string>;
  crmAiTargetMarkup: number;
  kinds: Array<{ kind: string; department: Dept | 'other' | 'excluded'; revenue: string; transactions: number }>;
  models: Array<{ department: Dept | 'other'; model: string; provider: string | null; calls: number | null; tokens: number | null; cost: string; callShare: string | null }>;
  split: SplitRow[];
  ownersAccumulated: Array<{ partnerId: string; name: string; share: string; amount: string }>;
  hasProfitShare: boolean; hasOwners: boolean;
}

/** Department colours (validated pair, CVD-safe). Colour follows the department on every chart. */
export const DEPT_COLOR: Record<Dept, string> = { content: '#257de0', crm: '#f47230' };
export const DEPT_LABEL: Record<Dept, string> = { content: t('Content'), crm: 'CRM' };
/** METRA ledger kinds → readable names. */
const KIND_LABEL: Record<string, string> = {
  post_simple: t('Simple posts'), post_advanced: t('Advanced posts'), post_image: t('Posts with image'),
  channel_monthly: t('Channels (monthly)'), channel_daily: t('Channels (daily)'), boost_charge: t('Boosts'),
  crm_ai_daily: t('AI in CRM'), crm_monthly: t('CRM accounts (monthly)'), bot_monthly: t('Bots (monthly)'),
  balance_adjustment: t('Balance adjustments'), adjustment: t('Adjustments'),
};
const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

const N = (s: string | number | null | undefined) => Number(s ?? 0);
const fmtMonth = axisDate('month');
const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;
const pad = (n: number) => String(n).padStart(2, '0');
const monthsBack = (n: number) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const thisMonth = () => monthsBack(0);

export const RANGES = { m3: () => monthsBack(2), m6: () => monthsBack(5), m12: () => monthsBack(11), all: () => '2026-04' } as const;
export type RangeKey = keyof typeof RANGES;

export function useMetraAnalytics(range: RangeKey) {
  const from = RANGES[range](), to = thisMonth();
  return useQuery({ queryKey: ['metra-analytics', from, to], queryFn: () => api.get<Analytics>(`/metra/analytics?from=${from}&to=${to}`) });
}

export function RangePicker({ value, onChange }: { value: RangeKey; onChange: (v: RangeKey) => void }) {
  return (
    <Segmented label={t('Period')} value={value} onChange={onChange}
      options={[{ value: 'm3', label: t('3 months') }, { value: 'm6', label: t('6 months') }, { value: 'm12', label: t('12 months') }, { value: 'all', label: t('Since April') }]} />
  );
}

/** Stacked monthly bars, one segment per department. */
export function DeptBars({ rows, field }: { rows: MonthRow[]; field: 'revenue' | 'aiCost' }) {
  const data = rows.map((r) => ({ month: r.month, content: N(r.content[field]), crm: N(r.crm[field]) }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} barCategoryGap="28%" margin={{ left: 4, right: 12, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} {...axisProps} minTickGap={12} />
        <YAxis tickFormatter={(v) => formatMoney(v, 'USD', { compact: true })} {...axisProps} width={76} />
        <Tooltip cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} content={({ active, payload, label }) => active && payload?.length ? (
          <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
            <div className="mb-1 font-medium text-ink">{fmtMonth(String(label))}</div>
            {(['content', 'crm'] as const).map((d) => {
              const v = Number(payload.find((p) => p.dataKey === d)?.value ?? 0);
              return <div key={d} className="flex items-center gap-2 text-ink-muted"><span className="size-2.5 rounded-sm" style={{ background: DEPT_COLOR[d] }} />{DEPT_LABEL[d]}: <span className="font-medium text-ink tabular">{formatMoney(v)}</span></div>;
            })}
          </div>
        ) : null} />
        {/* stroke = surface colour: the 2px gap between stacked segments */}
        <Bar dataKey="content" stackId="d" fill={DEPT_COLOR.content} stroke="#fff" strokeWidth={2} maxBarSize={30} isAnimationActive={false} />
        <Bar dataKey="crm" stackId="d" fill={DEPT_COLOR.crm} stroke="#fff" strokeWidth={2} radius={[4, 4, 0, 0]} maxBarSize={30} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function ModelsTable({ models }: { models: Analytics['models'] }) {
  if (!models.length) return <p className="px-5 py-6 text-center text-[13px] text-ink-subtle">{t('No AI usage in this period.')}</p>;
  return (
    <Table>
      <THead><Tr><Th>{t('Model')}</Th><Th numeric>{t('Calls')}</Th><Th numeric>{t('Share of calls')}</Th><Th numeric>{t('AI cost')}</Th></Tr></THead>
      <TBody>{models.map((m) => (
        <Tr key={m.model}>
          <Td><code className="text-[12px]">{m.model}</code></Td>
          <Td numeric>{m.calls?.toLocaleString() ?? '—'}</Td>
          <Td numeric>
            {m.callShare ? (
              <div className="flex items-center justify-end gap-2">
                <div className="h-1.5 w-16 rounded-full bg-surface-muted"><div className="h-1.5 rounded-full" style={{ width: `${Math.max(3, N(m.callShare))}%`, background: DEPT_COLOR[m.department as Dept] ?? '#64748b' }} /></div>
                <span className="w-12 tabular">{m.callShare}%</span>
              </div>
            ) : '—'}
          </Td>
          <Td numeric>{formatMoney(m.cost)}</Td>
        </Tr>
      ))}</TBody>
    </Table>
  );
}

function DepartmentCard({ dept, a }: { dept: Dept; a: Analytics }) {
  const last = a.months.at(-1)!;
  const kinds = a.kinds.filter((k) => k.department === dept);
  const revenue = N(dept === 'content' ? a.totals.contentRevenue : a.totals.crmRevenue);
  const cost = N(dept === 'content' ? a.totals.contentAiCost : a.totals.crmAiCost);
  const models = a.models.filter((m) => m.department === dept);
  const top = models.find((m) => m.calls !== null);
  return (
    <Card className="flex min-w-0 flex-col">
      <CardHeader title={<span className="flex items-center gap-2"><span className="size-3 rounded-sm" style={{ background: DEPT_COLOR[dept] }} />{DEPT_LABEL[dept]}</span>}
        description={t('Revenue {0} · AI cost {1} · margin {2}', { 0: formatMoney(revenue), 1: formatMoney(cost), 2: formatMoney(revenue - cost) })} />
      <dl className="grid grid-cols-2 gap-3 [&>*]:min-w-0 border-b border-border px-5 py-4 text-[13px] sm:grid-cols-3">
        {dept === 'content' ? <>
          <div><dt className="text-ink-subtle">{t('Paid channels ({0})', { 0: fmtMonth(last.month) })}</dt><dd className="text-lg font-semibold tabular">{last.connections.channels}</dd></div>
          <div><dt className="text-ink-subtle">{t('Paid posts ({0})', { 0: fmtMonth(last.month) })}</dt><dd className="text-lg font-semibold tabular">{last.connections.posts}</dd></div>
        </> : <>
          <div><dt className="text-ink-subtle">{t('Paid CRM accounts ({0})', { 0: fmtMonth(last.month) })}</dt><dd className="text-lg font-semibold tabular">{last.connections.crmAccounts}</dd></div>
          <div><dt className="text-ink-subtle">{t('Paid bots ({0})', { 0: fmtMonth(last.month) })}</dt><dd className="text-lg font-semibold tabular">{last.connections.bots}</dd></div>
        </>}
        <div className="col-span-2 sm:col-span-1"><dt className="text-ink-subtle">{t('Most used model')}</dt><dd className="truncate font-medium" title={top?.model}>{top ? `${top.model} · ${top.callShare}%` : '—'}</dd></div>
      </dl>
      <div className="border-b border-border">
        <div className="px-5 pt-4 text-[13px] font-medium text-ink-muted">{t('What customers pay for')}</div>
        {kinds.length ? <BarList items={kinds.map((k) => ({ name: kindLabel(k.kind), value: N(k.revenue) }))} /> : <p className="px-5 py-4 text-[13px] text-ink-subtle">{t('No spending in this period.')}</p>}
      </div>
      <div className="px-5 pt-4 text-[13px] font-medium text-ink-muted">{t('AI models')}</div>
      <ModelsTable models={models} />
    </Card>
  );
}

function MarkupCard({ a }: { a: Analytics }) {
  const rows = a.months.filter((m) => N(m.crm.aiCost) > 0 || N(m.crmAiRevenue) > 0);
  const total = N(a.totals.crmAiCost) > 0 ? N(a.totals.crmAiRevenue) / N(a.totals.crmAiCost) : null;
  return (
    <Card>
      <CardHeader title={t('CRM AI markup')} tip={t('What customers paid for AI in CRM divided by what the AI cost (OpenRouter). Target: ×{0}.', { 0: a.crmAiTargetMarkup })}
        description={total ? t('Period: ×{0} (target ×{1})', { 0: total.toFixed(2), 1: a.crmAiTargetMarkup }) : undefined} />
      {rows.length ? (
        <Table>
          <THead><Tr><Th>{t('Month')}</Th><Th numeric>{t('Customers paid')}</Th><Th numeric>{t('AI cost')}</Th><Th numeric>{t('Markup')}</Th></Tr></THead>
          <TBody>{rows.map((m) => {
            const mk = m.crmAiMarkup ? N(m.crmAiMarkup) : null;
            return (
              <Tr key={m.month}>
                <Td>{fmtMonth(m.month)}</Td>
                <Td numeric>{formatMoney(m.crmAiRevenue)}</Td>
                <Td numeric>{formatMoney(m.crm.aiCost)}</Td>
                <Td numeric>{mk === null ? <span className="text-ink-faint">{t('not billed')}</span> : <Badge tone={mk >= a.crmAiTargetMarkup * 0.95 ? 'positive' : 'warning'}>×{mk.toFixed(2)}</Badge>}</Td>
              </Tr>
            );
          })}</TBody>
        </Table>
      ) : <p className="px-5 py-6 text-center text-[13px] text-ink-subtle">{t('No CRM AI in this period.')}</p>}
    </Card>
  );
}

export function SplitCard({ a }: { a: Analytics }) {
  const owners = a.ownersAccumulated;
  const bonusNames = [...new Set(a.split.flatMap((s) => s.bonuses.map((b) => b.name)))];
  return (
    <Card>
      <CardHeader title={t('Profit and its split')}
        tip={t('Net profit of the month (Reports → Profit & loss). The technician bonus is a percent of profit before bonuses, only once monthly revenue reaches the threshold. The rest is split between owners by their shares. Nothing is paid out automatically.')}
        description={t('Nothing is paid out automatically: this shows what each person is entitled to.')} />
      {(!a.hasProfitShare || !a.hasOwners) && (
        <div className="px-5 pb-3">
          <Alert tone="info">
            {!a.hasProfitShare && <>{t('No team member has a profit bonus yet.')} <Link className="font-medium text-brand-700 hover:underline" to="/team">{t('Team → edit the person → Bonus: % of net profit')}</Link>. </>}
            {!a.hasOwners && <>{t('No owners with a share yet.')} <Link className="font-medium text-brand-700 hover:underline" to="/partners">{t('Add them under Partners')}</Link>.</>}
          </Alert>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-border text-[11.5px] font-medium uppercase tracking-wider text-ink-subtle">
              <th className="px-5 py-2.5 text-left font-medium">{t('Month')}</th>
              <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('Revenue (MRR)')}</th>
              <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('Net profit')}</th>
              {bonusNames.map((n) => <th key={n} className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('Bonus: {0}', { 0: n })}</th>)}
              <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('To owners')}</th>
              {owners.map((o) => <th key={o.partnerId} className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{o.name} · {Number(o.share)}%</th>)}
            </tr>
          </thead>
          <tbody>
            {a.split.map((s) => (
              <tr key={s.month} className="border-b border-border/60">
                <td className="whitespace-nowrap px-5 py-2">{fmtMonth(s.month)}</td>
                <td className="px-3 py-2 text-right">{formatMoney(s.mrr)}</td>
                <td className={`px-3 py-2 text-right font-medium ${N(s.netProfit) < 0 ? 'text-negative' : ''}`}>{formatMoney(s.netProfit)}</td>
                {bonusNames.map((n) => {
                  const b = s.bonuses.find((x) => x.name === n);
                  return (
                    <td key={n} className="whitespace-nowrap px-3 py-2 text-right">
                      {!b ? '—' : b.eligible ? formatMoney(b.amount) : <span className="text-ink-faint" title={t('Revenue below {0}', { 0: formatMoney(b.minMrr) })}>{t('below {0}', { 0: formatMoney(b.minMrr, 'USD', { compact: true }) })}</span>}
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-right">{N(s.remainder) > 0 ? formatMoney(s.remainder) : '—'}</td>
                {owners.map((o) => <td key={o.partnerId} className="px-3 py-2 text-right">{formatMoney(s.owners.find((x) => x.partnerId === o.partnerId)?.amount ?? 0)}</td>)}
              </tr>
            ))}
            {!!owners.length && (
              <tr className="bg-surface-muted/60 font-semibold">
                <td className="px-5 py-2" colSpan={3 + bonusNames.length + 1}>{t('Accumulated for owners in the period (not paid out)')}</td>
                {owners.map((o) => <td key={o.partnerId} className="px-3 py-2 text-right">{formatMoney(o.amount)}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs text-ink-subtle">{t('Net profit includes AI usage (added automatically from METRA), servers and salaries once paid (Recurring expenses, Team → Pay). Bonuses already paid as Team → Bonuses are added back before the percent is taken.')}</p>
    </Card>
  );
}

export function deptTable(a: Analytics | undefined, field: 'revenue' | 'aiCost') {
  return {
    columns: [
      { key: 'month', label: t('Month'), format: (v: unknown) => fmtMonth(String(v)) },
      { key: 'content', label: DEPT_LABEL.content, numeric: true, format: (v: unknown) => formatMoney(Number(v)) },
      { key: 'crm', label: DEPT_LABEL.crm, numeric: true, format: (v: unknown) => formatMoney(Number(v)) },
    ],
    rows: (a?.months ?? []).map((m) => ({ month: m.month, content: N(m.content[field]), crm: N(m.crm[field]) })),
  };
}
export const deptLegend = () => (['content', 'crm'] as const).map((d) => ({ label: DEPT_LABEL[d], color: DEPT_COLOR[d] }));

/** Departments block for the Overview: revenue by department + the OpenRouter balance. */
export function DepartmentsOverview() {
  const q = useMetraAnalytics('m6');
  const a = q.data;
  return (
    <section className="mt-6 grid gap-6 xl:grid-cols-3 [&>*]:min-w-0">
      <div className="xl:col-span-2">
        <ChartFrame title={t('Revenue by department')} legend={deptLegend()} table={deptTable(a, 'revenue')}
          tip={t('Content and CRM, last 6 months: what customers spent from their METRA balance. Details: Metrics → CRM and Content.')}
          empty={q.isError ? t('Could not load METRA AI data.') : a && !a.months.some((m) => N(m.content.revenue) || N(m.crm.revenue)) && t('No METRA data yet.')}>
          {a ? <DeptBars rows={a.months} field="revenue" /> : <PageLoader />}
        </ChartFrame>
        {a && (
          <div className="mt-3 grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
            {[
              [t('Content, 6 months'), a.totals.contentRevenue],
              [t('CRM, 6 months'), a.totals.crmRevenue],
              [t('AI cost, 6 months'), a.totals.aiUsageCost],
              [t('Net profit, 6 months'), a.totals.netProfit],
            ].map(([l, v]) => (
              <div key={l} className="rounded-card border border-border bg-surface px-4 py-3">
                <div className="text-ink-subtle">{l}</div>
                <div className={`text-[16px] font-semibold tabular ${N(v) < 0 ? 'text-negative' : ''}`}>{formatMoney(v!)}</div>
              </div>
            ))}
          </div>
        )}
        <Link to="/metrics?tab=departments" className="mt-2 inline-block text-[13px] font-medium text-brand-700 hover:underline">{t('Users, models, connections and markup →')}</Link>
      </div>
      <OpenRouterCard />
    </section>
  );
}

/** Profit split for the Partners page, with its own period. */
export function ProfitSplitSection() {
  const [range, setRange] = useState<RangeKey>('all');
  const q = useMetraAnalytics(range);
  return (
    <div className="mb-5 space-y-3">
      <RangePicker value={range} onChange={setRange} />
      {q.isPending ? <PageLoader /> : q.isError ? <Alert>{t('Could not load METRA AI data.')}</Alert> : <SplitCard a={q.data!} />}
    </div>
  );
}

export function MetraAnalytics() {
  const [range, setRange] = useState<RangeKey>('m6');
  const q = useMetraAnalytics(range);
  const a = q.data;
  const legend = deptLegend();
  const markup = a && N(a.totals.crmAiCost) > 0 ? N(a.totals.crmAiRevenue) / N(a.totals.crmAiCost) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3"><RangePicker value={range} onChange={setRange} /></div>
      {q.isPending ? <PageLoader /> : q.isError ? <Alert>{t('Could not load METRA AI data.')}</Alert> : a && (<>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <KpiCard label={t('Content revenue')} explanation={t('What customers spent from their balance on posts, channels and boosts.')} value={formatMoney(a.totals.contentRevenue)} footnote={t('AI cost {0}', { 0: formatMoney(a.totals.contentAiCost) })} />
          <KpiCard label={t('CRM revenue')} explanation={t('What customers spent from their balance on CRM: AI replies, CRM accounts and bots.')} value={formatMoney(a.totals.crmRevenue)} footnote={t('AI cost {0}', { 0: formatMoney(a.totals.crmAiCost) })} />
          <KpiCard label={t('AI cost (actual use)')} explanation={t('What the AI calls cost according to METRA\'s own log (OpenRouter and other providers).')} value={formatMoney(a.totals.aiUsageCost)} />
          <KpiCard label={t('AI in expenses')} explanation={t('Expenses in the "AI" category: AI usage added automatically from METRA every month, plus anything entered by hand. This is what reduces profit.')} value={formatMoney(a.totals.aiPaid)} />
          <KpiCard label={t('CRM AI markup')} explanation={t('What customers paid for AI in CRM divided by its cost. Target ×{0}.', { 0: a.crmAiTargetMarkup })} value={markup ? `×${markup.toFixed(2)}` : '—'} footnote={t('target ×{0}', { 0: a.crmAiTargetMarkup })} />
          <KpiCard label={t('Net profit')} explanation={t('Revenue (top-ups) minus all expenses, for the period. Same as Reports → Profit & loss.')} value={formatMoney(a.totals.netProfit)} footnote={t('Revenue {0}', { 0: formatMoney(a.totals.revenue) })} />
        </div>

        {N(a.totals.excluded) > 0 && (
          <Alert tone="info">{t('Balance adjustments of {0} in this period are not counted as department revenue: they are manual corrections of balances, not money.', { 0: formatMoney(a.totals.excluded) })}</Alert>
        )}

        <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
          <ChartFrame title={t('Revenue by department')} tip={t('Balance spending per month. Top-ups (the money) are under Income; customers spend them over time.')} legend={legend} table={deptTable(a, 'revenue')}>
            <DeptBars rows={a.months} field="revenue" />
          </ChartFrame>
          <ChartFrame title={t('AI cost by department')} tip={t('Provider cost of AI calls per month, from METRA\'s log.')} legend={legend} table={deptTable(a, 'aiCost')}>
            <DeptBars rows={a.months} field="aiCost" />
          </ChartFrame>
        </div>

        <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
          <MarkupCard a={a} />
          <OpenRouterCard />
        </div>

        <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
          <DepartmentCard dept="content" a={a} />
          <DepartmentCard dept="crm" a={a} />
        </div>

        <p className="text-xs text-ink-subtle">
          {t('The profit split between the technician and owners is under Partners & Profit.')}{' '}
          {t('Connections are counted from charges: a channel, CRM account or bot billed in the month. Product tiers of posts (e.g. News, Quality, Fast) are not in METRA\'s export yet; posts are grouped by how they are billed.')}
        </p>
      </>)}
    </div>
  );
}
