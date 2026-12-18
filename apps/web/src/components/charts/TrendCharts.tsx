import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { AXIS_TEXT, GRID, SERIES } from './theme';
import { t, intlLocale } from '@/lib/i18n';

export const axisDate = (bucket: 'day' | 'week' | 'month') => (v: string) => {
  const d = new Date(v + 'T00:00:00');
  return bucket === 'month' ? d.toLocaleDateString(intlLocale, { month: 'short', year: '2-digit' }) : d.toLocaleDateString(intlLocale, { month: 'short', day: 'numeric' });
};
const compact = (v: number) => formatMoney(v, 'USD', { compact: true });

function MoneyTooltip({ active, payload, label, labelFormat }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
      <div className="mb-1 font-medium text-ink">{labelFormat(label)}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-6 text-ink-muted">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} />{p.name}</span>
          <span className="font-medium text-ink tabular">{p.dataKey === 'totalCustomers' || p.dataKey === 'newCustomers' ? p.value : formatMoney(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;

/** Revenue vs costs per period: grouped thin bars on one shared money axis. */
export function RevenueCostsChart({ data, bucket }: { data: Array<{ period: string; revenue: number; expenses: number }>; bucket: 'day' | 'week' | 'month' }) {
  const fmt = axisDate(bucket);
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="period" tickFormatter={fmt} {...axisProps} minTickGap={16} />
        <YAxis tickFormatter={compact} {...axisProps} width={56} />
        <Tooltip cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} content={<MoneyTooltip labelFormat={fmt} />} />
        <Bar dataKey="revenue" name={t('Revenue')} fill={SERIES.revenue} radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Bar dataKey="expenses" name={t('Costs')} fill={SERIES.costs} radius={[4, 4, 0, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Profit per period as a single line with a zero baseline (below zero = loss). */
export function ProfitChart({ data, bucket }: { data: Array<{ period: string; profit: number }>; bucket: 'day' | 'week' | 'month' }) {
  const fmt = axisDate(bucket);
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="period" tickFormatter={fmt} {...axisProps} minTickGap={16} />
        <YAxis tickFormatter={compact} {...axisProps} width={56} />
        <ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip content={<MoneyTooltip labelFormat={fmt} />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
        <Line type="linear" dataKey="profit" name={t('Profit')} stroke={SERIES.profit} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function CustomerGrowthChart({ data, bucket }: { data: Array<{ period: string; totalCustomers: number }>; bucket: 'day' | 'week' | 'month' }) {
  const fmt = axisDate(bucket);
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="period" tickFormatter={fmt} {...axisProps} minTickGap={16} />
        <YAxis allowDecimals={false} {...axisProps} width={40} />
        <Tooltip content={<MoneyTooltip labelFormat={fmt} />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
        <Line type="stepAfter" dataKey="totalCustomers" name={t('Customers')} stroke={SERIES.revenue} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Payback: money put in vs net profit earned, both running totals; where earned crosses invested the business has paid back. */
export function PaybackChart({ data }: { data: Array<{ period: string; invested: number; earned: number }> }) {
  const fmt = axisDate('month');
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="period" tickFormatter={fmt} {...axisProps} minTickGap={16} />
        <YAxis tickFormatter={compact} {...axisProps} width={56} />
        <ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip content={<MoneyTooltip labelFormat={fmt} />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
        <Line type="stepAfter" dataKey="invested" name={t('Invested')} stroke={SERIES.costs} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
        <Line type="linear" dataKey="earned" name={t('Earned since the start')} stroke={SERIES.profit} strokeWidth={2} dot={{ r: 3, strokeWidth: 2, stroke: '#fff' }} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}
