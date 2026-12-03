import { formatMoney } from '@/lib/format';
import { Tooltip } from '@/components/ui';
import { MAGNITUDE } from './theme';
import { t, tName } from '@/lib/i18n';

/** Ranked horizontal bars with direct labels (one hue: magnitude, not identity). */
export function BarList({ items, total, max = 8 }: { items: Array<{ name: string; value: number }>; total?: number; max?: number }) {
  const shown = items.slice(0, max);
  const rest = items.slice(max);
  const rows = rest.length ? [...shown, { name: t("Other ({0})", { 0: rest.length }), value: rest.reduce((s, r) => s + r.value, 0) }] : shown;
  const peak = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  const sum = total ?? rows.reduce((s, r) => s + r.value, 0);
  return (
    <ul className="space-y-3 px-5 py-4">
      {rows.map((r) => (
        <li key={r.name}>
          <Tooltip content={`${tName(r.name)}: ${formatMoney(r.value)}${sum ? ` · ${t('{0}% of total', { 0: ((r.value / sum) * 100).toFixed(1) })}` : ''}`}>
            <div className="group cursor-default">
              <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
                <span className="truncate text-ink">{tName(r.name)}</span>
                <span className="shrink-0 font-medium tabular text-ink">{formatMoney(r.value)}</span>
              </div>
              <div className="h-2 rounded-full bg-surface-muted">
                <div className="h-2 rounded-full transition-opacity group-hover:opacity-80" style={{ width: `${Math.max(2, (Math.abs(r.value) / peak) * 100)}%`, background: MAGNITUDE }} />
              </div>
            </div>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}
