import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { axisDate } from './TrendCharts';
import { AXIS_TEXT, GRID, SCENARIO, SERIES } from './theme';
import { t } from '@/lib/i18n';

const fmtMonth = axisDate('month');
const compact = (v: number) => formatMoney(v, 'USD', { compact: true });
const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;

export interface ProjectionRow {
  month: string;
  revenueActual: number | null; costsActual: number | null;
  revenueProjected: number | null; costsProjected: number | null;
}

function ProjectionTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as ProjectionRow;
  const actual = row.revenueActual !== null;
  const rev = actual ? row.revenueActual : row.revenueProjected;
  const costs = actual ? row.costsActual : row.costsProjected;
  if (rev === null && costs === null) return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
      <div className="mb-1 font-medium text-ink">{fmtMonth(label)} · <span className="font-normal text-ink-subtle">{actual ? t('Actual') : t('Projected')}</span></div>
      {[['Revenue', rev, SERIES.revenue], ['Costs', costs, SERIES.costs], ['Profit', (rev ?? 0) - (costs ?? 0), null]].map(([name, v, c]) => (
        <div key={name as string} className="flex items-center justify-between gap-6 text-ink-muted">
          <span className="inline-flex items-center gap-1.5">{c && <span className="size-2 rounded-sm" style={{ background: c as string }} />}{name}</span>
          <span className="font-medium text-ink tabular">{formatMoney(v as number)}</span>
        </div>
      ))}
    </div>
  );
}

/** Revenue and costs: actual months solid, projected months dashed, divided at the current month. */
export function ProjectionChart({ data, todayMonth }: { data: ProjectionRow[]; todayMonth: string }) {
  const line = { type: 'linear' as const, strokeWidth: 2, dot: false, activeDot: { r: 4, strokeWidth: 2, stroke: '#fff' }, connectNulls: true, isAnimationActive: false };
  return (
    <ResponsiveContainer width="100%" height={280}>
      <LineChart data={data} margin={{ left: 4, right: 12, top: 16 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} {...axisProps} minTickGap={20} />
        <YAxis tickFormatter={compact} {...axisProps} width={56} />
        <ReferenceLine x={todayMonth} stroke="#94a3b8" strokeDasharray="2 2" label={{ value: t('Today'), position: 'top', fill: AXIS_TEXT, fontSize: 11 }} />
        <Tooltip content={<ProjectionTooltip />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
        <Line {...line} dataKey="revenueActual" name={t('Revenue')} stroke={SERIES.revenue} />
        <Line {...line} dataKey="costsActual" name={t('Costs')} stroke={SERIES.costs} />
        <Line {...line} dataKey="revenueProjected" name={t('Revenue (projected)')} stroke={SERIES.revenue} strokeDasharray="6 4" />
        <Line {...line} dataKey="costsProjected" name={t('Costs (projected)')} stroke={SERIES.costs} strokeDasharray="6 4" />
      </LineChart>
    </ResponsiveContainer>
  );
}

export type CashRow = { month: string; conservative: number; base: number; aggressive: number };
const SCENARIO_NAMES = { conservative: 'Conservative', base: 'Base', aggressive: 'Aggressive' } as const;

function CashTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
      <div className="mb-1 font-medium text-ink">{t('End of')} {fmtMonth(label)}</div>
      {[...payload].reverse().map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-6 text-ink-muted">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} />{p.name}</span>
          <span className="font-medium text-ink tabular">{formatMoney(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** Projected cash balance in each scenario, with a zero line (below = cash runs out). */
export function ScenarioCashChart({ data, selected }: { data: CashRow[]; selected: keyof typeof SCENARIO }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} {...axisProps} minTickGap={20} />
        <YAxis tickFormatter={compact} {...axisProps} width={56} />
        <ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip content={<CashTooltip />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
        {(Object.keys(SCENARIO) as Array<keyof typeof SCENARIO>).map((s) => (
          <Line key={s} type="linear" dataKey={s} name={SCENARIO_NAMES[s]} stroke={SCENARIO[s]} strokeWidth={s === selected ? 3 : 2}
            dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
