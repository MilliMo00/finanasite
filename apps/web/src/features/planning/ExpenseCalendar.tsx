import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Card, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { todayISO } from '@/lib/form';
import { useCalendar, type CalendarItem } from './api';
import { t, intlLocale } from '@/lib/i18n';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const itemTone = (i: CalendarItem) =>
  i.overdue ? 'border-negative/30 bg-negative-soft text-negative'
    : i.status === 'paid' ? 'border-positive/30 bg-positive-soft text-positive'
      : i.status === 'skipped' || i.status === 'cancelled' ? 'border-border bg-surface-muted text-ink-faint line-through decoration-1'
        : i.kind === 'planned' ? 'border-brand-500/30 bg-brand-50 text-brand-700'
          : 'border-border bg-surface-muted text-ink-muted';

/** Month grid of every future payment: planned expenses and recurring bills (stored and projected). */
export function ExpenseCalendar({ onDayClick }: { onDayClick?: (date: string) => void }) {
  const today = todayISO();
  const [cursor, setCursor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const { from, to, days } = useMemo(() => {
    const first = new Date(cursor);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7)); // back to Monday
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const end = new Date(last);
    end.setDate(last.getDate() + (6 - ((last.getDay() + 6) % 7)));
    const out: Date[] = [];
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) out.push(new Date(d));
    return { from: iso(start), to: iso(end), days: out };
  }, [cursor]);
  const cal = useCalendar(from, to);
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const i of cal.data ?? []) m.set(i.dueOn, [...(m.get(i.dueOn) ?? []), i]);
    return m;
  }, [cal.data]);
  const monthKey = iso(cursor).slice(0, 7);
  const monthTotal = (cal.data ?? [])
    .filter((i) => i.dueOn.startsWith(monthKey) && !['paid', 'skipped', 'cancelled'].includes(i.status))
    .reduce((s, i) => s + (i.amountUsd ?? 0), 0);
  const shift = (n: number) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1));

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => shift(-1)} aria-label={t('Previous month')}><ChevronLeft className="size-4" /></Button>
          <Button variant="ghost" size="sm" onClick={() => shift(1)} aria-label={t('Next month')}><ChevronRight className="size-4" /></Button>
        </div>
        <h3 className="text-[15px] font-semibold">{cursor.toLocaleDateString(intlLocale, { month: 'long', year: 'numeric' })}</h3>
        {cal.isFetching && <Spinner className="size-4" />}
        <span className="ml-auto text-[13px] text-ink-subtle">{t('Still to pay this month:')} <b className="text-ink tabular">{formatMoney(monthTotal)}</b></span>
      </div>
      <div className="flex flex-wrap gap-4 px-5 pt-3 text-xs text-ink-subtle">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-brand-500/30 bg-brand-50" />{t('Planned')}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-border bg-surface-muted" />{t('Recurring')}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-negative/30 bg-negative-soft" />{t('Overdue')}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-positive/30 bg-positive-soft" />{t('Paid')}</span>
        <span>{t('* projected from schedule')}</span>
      </div>
      <div className="overflow-x-auto p-3">
        <div className="grid min-w-[720px] grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border">
          {WEEKDAYS.map((w) => <div key={w} className="bg-surface-muted px-2 py-1.5 text-xs font-medium text-ink-subtle">{w}</div>)}
          {days.map((d) => {
            const key = iso(d);
            const items = byDay.get(key) ?? [];
            const inMonth = d.getMonth() === cursor.getMonth();
            return (
              <div
                key={key}
                onClick={onDayClick && key >= today ? () => onDayClick(key) : undefined}
                className={cn('min-h-24 bg-surface p-1.5', !inMonth && 'bg-surface-muted/50', onDayClick && key >= today && 'cursor-pointer hover:bg-surface-muted/60')}
              >
                <div className={cn('mb-1 text-xs tabular', !inMonth ? 'text-ink-faint' : 'text-ink-muted', key === today && 'inline-flex size-5 items-center justify-center rounded-full bg-brand-600 font-semibold text-white')}>
                  {d.getDate()}
                </div>
                <ul className="space-y-1">
                  {items.slice(0, 4).map((i) => (
                    <li key={`${i.kind}-${i.id}`} title={`${i.name} — ${formatMoney(i.amount, i.currency)} (${i.kind}, ${i.status})`}
                      className={cn('truncate rounded border px-1.5 py-0.5 text-[11.5px] leading-tight', itemTone(i))}>
                      <span className="font-medium tabular">{formatMoney(i.amountUsd ?? i.amount, i.amountUsd === null ? i.currency : 'USD', { compact: true })}</span> {i.name}{i.status === 'projected' && '*'}
                    </li>
                  ))}
                  {items.length > 4 && <li className="px-1 text-[11px] text-ink-subtle">+{items.length - 4} {t('more')}</li>}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
