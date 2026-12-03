import { Calendar } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Input } from './Field';
import { t } from '@/lib/i18n';

export const PRESETS = [
  { value: '7d', label: t('7 days') },
  { value: '30d', label: t('30 days') },
  { value: '3m', label: t('3 months') },
  { value: '6m', label: t('6 months') },
  { value: '12m', label: t('12 months') },
  { value: 'custom', label: t('Custom') },
] as const;
export type Preset = (typeof PRESETS)[number]['value'];
export interface PeriodValue { preset: Preset; from?: string; to?: string }

export function PeriodFilter({ value, onChange }: { value: PeriodValue; onChange: (v: PeriodValue) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-border bg-surface p-0.5 shadow-xs" role="radiogroup" aria-label={t('Period')}>
        {PRESETS.map((p) => (
          <button
            key={p.value}
            role="radio"
            aria-checked={value.preset === p.value}
            onClick={() => onChange({ ...value, preset: p.value })}
            className={cn(
              'shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors',
              value.preset === p.value ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <Calendar className="size-4 text-ink-faint" />
          <Input type="date" aria-label={t('From')} className="h-8 w-36" value={value.from ?? ''} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          <span className="text-ink-faint">–</span>
          <Input type="date" aria-label={t('To')} className="h-8 w-36" value={value.to ?? ''} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </div>
      )}
    </div>
  );
}

/** Resolve a preset into from/to (client-side, for list filters). */
export function periodRange(v: PeriodValue): { from?: string; to?: string } {
  if (v.preset === 'custom') return { from: v.from || undefined, to: v.to || undefined };
  const to = new Date();
  const from = new Date(to);
  const days = { '7d': 6, '30d': 29 }[v.preset as '7d' | '30d'];
  if (days !== undefined) from.setDate(from.getDate() - days);
  else {
    from.setMonth(from.getMonth() - { '3m': 3, '6m': 6, '12m': 12 }[v.preset as '3m' | '6m' | '12m']);
    from.setDate(from.getDate() + 1);
  }
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: iso(from), to: iso(to) };
}
