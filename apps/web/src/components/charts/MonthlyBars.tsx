import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { axisDate } from './TrendCharts';
import { AXIS_TEXT, GRID, MAGNITUDE } from './theme';
import { t } from '@/lib/i18n';

const fmtMonth = axisDate('month');
const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;

/** Single-series monthly spend (one hue: magnitude). The current month is "so far". */
export function MonthlyBars({ data, name = 'Spent' }: { data: Array<{ month: string; value: number }>; name?: string }) {
  const current = data.at(-1)?.month;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} barCategoryGap="28%" margin={{ left: 4, right: 12, top: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="month" tickFormatter={fmtMonth} {...axisProps} minTickGap={16} />
        <YAxis tickFormatter={(v) => formatMoney(v, 'USD', { compact: true })} {...axisProps} width={56} />
        <Tooltip cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} content={({ active, payload, label }) => active && payload?.length ? (
          <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
            <div className="font-medium text-ink">{fmtMonth(String(label))}{label === current && <span className="font-normal text-ink-subtle"> {t('· so far')}</span>}</div>
            <div className="text-ink-muted">{name}: <span className="font-medium text-ink tabular">{formatMoney(Number(payload[0]!.value))}</span></div>
          </div>
        ) : null} />
        <Bar dataKey="value" name={name} fill={MAGNITUDE} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}
