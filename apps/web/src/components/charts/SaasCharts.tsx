import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { axisDate } from './TrendCharts';
import { AXIS_TEXT, GRID, SERIES } from './theme';
import { t } from '@/lib/i18n';

const fmtMonth = axisDate('month');
const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;

/** Category slots 1–2 (validated pair) for gained vs lost customers. */
export const MOVEMENT = { gained: SERIES.revenue, lost: SERIES.costs } as const;

function Tip({ active, payload, label, money }: any) {
  if (!active || !payload?.length) return null;
  const partial = payload[0].payload.partial;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
      <div className="mb-1 font-medium text-ink">{fmtMonth(label)}{partial && <span className="font-normal text-ink-subtle"> {t('· so far')}</span>}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-6 text-ink-muted">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} />{p.name}</span>
          <span className="font-medium text-ink tabular">{money ? formatMoney(p.value) : p.value}</span>
        </div>
      ))}
    </div>
  );
}

export function MrrChart({ data }: { data: Array<{ month: string; mrr: number; partial: boolean }> }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} {...axisProps} minTickGap={20} />
        <YAxis tickFormatter={(v) => formatMoney(v, 'USD', { compact: true })} {...axisProps} width={56} />
        <Tooltip content={<Tip money />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
        <Line type="linear" dataKey="mrr" name={t('MRR')} stroke={SERIES.revenue} strokeWidth={2} isAnimationActive={false}
          dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function CustomerMovementChart({ data }: { data: Array<{ month: string; gained: number; lost: number; partial: boolean }> }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ left: 4, right: 12, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} {...axisProps} minTickGap={20} />
        <YAxis allowDecimals={false} {...axisProps} width={32} />
        <Tooltip content={<Tip />} cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} />
        <Bar dataKey="gained" name={t('New & returning')} fill={MOVEMENT.gained} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
        <Bar dataKey="lost" name={t('Churned')} fill={MOVEMENT.lost} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}
