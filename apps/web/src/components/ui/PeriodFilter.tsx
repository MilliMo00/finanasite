import { useEffect, useState } from 'react';
import { Popover } from 'radix-ui';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { intlLocale, t } from '@/lib/i18n';

/** The choices shown everywhere. Older presets (30d, 6m, 12m) still resolve, for saved links and the API. */
export const PRESETS = [
  { value: '7d', label: t('7 days') },
  { value: 'month', label: t('This month') },
  { value: '3m', label: t('3 months') },
] as const;
export type Preset = '7d' | 'month' | '30d' | '3m' | '6m' | '12m' | 'custom';
export interface PeriodValue { preset: Preset; from?: string; to?: string }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y!, m! - 1, d!); };
const shortDate = (s: string, withYear = false) =>
  parse(s).toLocaleDateString(intlLocale, { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).replace('.', '');

/** "1 ноя – 15 ноя" (year shown when it is not this year). */
export function rangeLabel(from: string, to: string) {
  const thisYear = String(new Date().getFullYear());
  const withYear = from.slice(0, 4) !== thisYear || to.slice(0, 4) !== thisYear;
  return from === to ? shortDate(from, withYear) : `${shortDate(from, withYear)} – ${shortDate(to, withYear)}`;
}

export function PeriodFilter({ value, onChange }: { value: PeriodValue; onChange: (v: PeriodValue) => void }) {
  const [open, setOpen] = useState(false);
  const custom = value.preset === 'custom';
  const tab = (active: boolean) => cn(
    'shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors',
    active ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
  );
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-border bg-surface p-0.5 shadow-xs" role="radiogroup" aria-label={t('Period')}>
      {PRESETS.map((p) => (
        <button key={p.value} role="radio" aria-checked={value.preset === p.value} onClick={() => onChange({ preset: p.value })} className={tab(value.preset === p.value)}>
          {p.label}
        </button>
      ))}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button role="radio" aria-checked={custom} className={cn(tab(custom), 'inline-flex items-center gap-1.5')}>
            <CalendarDays className="size-3.5" />
            {custom && value.from && value.to ? rangeLabel(value.from, value.to) : t('Custom dates')}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="end" sideOffset={6} collisionPadding={12}
            className="z-50 rounded-xl border border-border bg-surface p-3 shadow-pop outline-none">
            <RangeCalendar initial={custom ? value : undefined}
              onApply={(from, to) => { onChange({ preset: 'custom', from, to }); setOpen(false); }}
              onCancel={() => setOpen(false)} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

/** A bank-app style range picker: tap the first day, then the last day, then "Show". */
export function RangeCalendar({ initial, onApply, onCancel }: {
  initial?: { from?: string; to?: string }; onApply: (from: string, to: string) => void; onCancel: () => void;
}) {
  const today = iso(new Date());
  const [from, setFrom] = useState<string | null>(initial?.from ?? null);
  const [to, setTo] = useState<string | null>(initial?.to ?? null);
  const [hover, setHover] = useState<string | null>(null);
  // The right-hand month shown; the left one is the month before it.
  const [month, setMonth] = useState(() => { const d = parse(initial?.to ?? today); return new Date(d.getFullYear(), d.getMonth(), 1); });
  useEffect(() => { setHover(null); }, [from, to]);

  const pick = (d: string) => {
    if (!from || to) { setFrom(d); setTo(null); return; }
    if (d < from) { setTo(from); setFrom(d); } else setTo(d);
  };
  const end = to ?? (from && hover ? hover : null);
  const [lo, hi] = from && end ? (end < from ? [end, from] : [from, end]) : [from, from];

  const quick: Array<[string, () => [string, string]]> = [
    [t('Last month'), () => { const n = new Date(); return [iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), iso(new Date(n.getFullYear(), n.getMonth(), 0))]; }],
    [t('30 days'), () => { const n = new Date(); return [iso(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 29)), today]; }],
    [t('This year'), () => [`${today.slice(0, 4)}-01-01`, today]],
  ];

  const months = [new Date(month.getFullYear(), month.getMonth() - 1, 1), month];
  return (
    <div className="w-[min(92vw,560px)]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" aria-label={t('Previous month')} className="rounded-md p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="size-4" /></button>
        <div className="text-[12.5px] text-ink-subtle">
          {!from ? t('Choose the first day') : !to ? t('Now choose the last day') : rangeLabel(from, to)}
        </div>
        <button type="button" aria-label={t('Next month')} className="rounded-md p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="size-4" /></button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2" onMouseLeave={() => setHover(null)}>
        {months.map((m, i) => (
          <MonthGrid key={iso(m)} month={m} today={today} lo={lo} hi={hi} edges={[from, to ?? (from && hover ? hover : null)]}
            className={i === 0 ? 'hidden sm:block' : undefined} onPick={pick} onHover={(d) => from && !to && setHover(d)} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
        {quick.map(([label, range]) => (
          <button key={label} type="button" className="rounded-full border border-border px-2.5 py-0.5 text-[12px] text-ink-muted hover:border-border-strong hover:text-ink"
            onClick={() => { const [a, b] = range(); setFrom(a); setTo(b); setMonth(new Date(parse(b).getFullYear(), parse(b).getMonth(), 1)); }}>
            {label}
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{t('Cancel')}</Button>
          <Button size="sm" disabled={!from} onClick={() => from && onApply(from, to ?? from)}>{t('Show')}</Button>
        </div>
      </div>
    </div>
  );
}

function MonthGrid({ month, today, lo, hi, edges, onPick, onHover, className }: {
  month: Date; today: string; lo: string | null; hi: string | null; edges: [string | null, string | null];
  onPick: (d: string) => void; onHover: (d: string) => void; className?: string;
}) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: Array<string | null> = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => iso(new Date(month.getFullYear(), month.getMonth(), i + 1)))];
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(intlLocale, { weekday: 'short' }));
  const title = first.toLocaleDateString(intlLocale, { month: 'long', year: 'numeric' }).replace(' г.', '');
  return (
    <div className={className}>
      <div className="mb-1.5 text-center text-[13px] font-semibold capitalize">{title}</div>
      <div className="grid grid-cols-7 text-center text-[11px] uppercase text-ink-faint">{weekdays.map((w) => <div key={w} className="py-1">{w}</div>)}</div>
      <div className="grid grid-cols-7">
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const inRange = !!lo && !!hi && d >= lo && d <= hi;
          const isEdge = d === edges[0] || d === edges[1];
          const col = i % 7;
          return (
            <div key={d} className={cn('py-0.5', inRange && 'bg-brand-50', inRange && (d === lo || col === 0) && 'rounded-l-full', inRange && (d === hi || col === 6) && 'rounded-r-full')}>
              <button type="button" onClick={() => onPick(d)} onMouseEnter={() => onHover(d)}
                className={cn('mx-auto flex size-8 items-center justify-center rounded-full text-[13px] tabular transition-colors',
                  isEdge ? 'bg-brand-600 font-semibold text-white' : 'hover:bg-surface-muted',
                  !isEdge && d === today && 'font-semibold text-brand-700 ring-1 ring-brand-500/40',
                  !isEdge && d > today && 'text-ink-faint')}>
                {Number(d.slice(8))}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Resolve a preset into from/to (client-side, for list filters). */
export function periodRange(v: PeriodValue): { from?: string; to?: string } {
  if (v.preset === 'custom') return { from: v.from || undefined, to: v.to || undefined };
  const to = new Date();
  const from = new Date(to);
  if (v.preset === 'month') from.setDate(1);
  else if (v.preset === '7d' || v.preset === '30d') from.setDate(from.getDate() - (v.preset === '7d' ? 6 : 29));
  else {
    from.setMonth(from.getMonth() - { '3m': 3, '6m': 6, '12m': 12 }[v.preset]);
    from.setDate(from.getDate() + 1);
  }
  return { from: iso(from), to: iso(to) };
}
