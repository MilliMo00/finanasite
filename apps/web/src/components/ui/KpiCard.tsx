import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card } from './Card';
import { InfoTip } from './Tooltip';
import { t, tServer } from '@/lib/i18n';

export interface KpiCardProps {
  label: string;
  /** Plain-language explanation shown in a tooltip. */
  explanation: string;
  value: ReactNode;
  /** Shown instead of a value when inputs are missing — never a misleading number. */
  insufficientData?: boolean;
  change?: { value: number; label?: string; goodWhen?: 'up' | 'down' } | null;
  icon?: ReactNode;
  footnote?: ReactNode;
  /** How the number is calculated: opens on hover (or tap) below the card. */
  details?: ReactNode;
}

export interface BreakdownRow { label: ReactNode; value: ReactNode; op?: '+' | '−' | '=' | ''; hint?: ReactNode; tone?: 'positive' | 'negative' }

/** A calculation written out: label · value lines, "=" lines as totals. */
export function Breakdown({ rows, note }: { rows: BreakdownRow[]; note?: ReactNode }) {
  return (
    <div className="text-[12.5px]">
      <ul className="grid gap-1">
        {rows.map((r, i) => (
          <li key={i} className={cn('flex items-baseline justify-between gap-3', r.op === '=' && 'mt-1 border-t border-border pt-1.5 font-semibold text-ink')}>
            <span className={cn('min-w-0', r.op !== '=' && 'text-ink-muted')}>
              {r.op && r.op !== '=' ? <span className="mr-1 inline-block w-3 text-ink-faint">{r.op}</span> : r.op === '=' ? <span className="mr-1 inline-block w-3">=</span> : null}
              {r.label}
              {r.hint && <span className="block pl-4 text-[11.5px] text-ink-faint">{r.hint}</span>}
            </span>
            <span className={cn('shrink-0 tabular', r.tone === 'negative' && 'text-negative', r.tone === 'positive' && 'text-positive')}>{r.value}</span>
          </li>
        ))}
      </ul>
      {note && <p className="mt-2 text-[11.5px] leading-snug text-ink-subtle">{note}</p>}
    </div>
  );
}

export function KpiCard({ label, explanation, value, insufficientData, change, icon, footnote, details }: KpiCardProps) {
  const good = change ? (change.goodWhen === 'down' ? change.value <= 0 : change.value >= 0) : true;
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = !!details && (hover || pinned);
  return (
    <Card className={cn('relative p-5', details && 'cursor-pointer', open && 'z-30 ring-1 ring-brand-500/30')}
      {...(details ? {
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        onClick: () => setPinned((p) => !p), role: 'button', tabIndex: 0, 'aria-expanded': open,
        onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPinned((p) => !p); } },
      } : {})}>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink-subtle">
          {label}
          <InfoTip>{explanation}</InfoTip>
        </span>
        {icon && <span className="text-ink-faint">{icon}</span>}
      </div>
      <div className="mt-2 text-[26px] font-semibold tracking-tight tabular">
        {insufficientData ? <span className="text-base font-medium text-ink-faint">{t('Insufficient data')}</span> : value}
      </div>
      <div className="mt-1 flex min-h-5 items-center gap-2 text-xs">
        {change && !insufficientData && (
          <span className={cn('inline-flex items-center font-medium', good ? 'text-positive' : 'text-negative')}>
            {change.value >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
            {Math.abs(change.value).toFixed(1)}%
          </span>
        )}
        {(change?.label || footnote) && <span className="text-ink-subtle">{change?.label ?? (typeof footnote === 'string' ? tServer(footnote) : footnote)}</span>}
        {details && <ChevronDown className={cn('ml-auto size-3.5 shrink-0 text-ink-faint transition-transform', open && 'rotate-180')} />}
      </div>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 -mt-2 rounded-b-xl border border-t-0 border-border bg-surface px-5 pb-4 pt-3 shadow-pop" onClick={(e) => e.stopPropagation()}>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{t('How it is calculated')}</div>
          {details}
        </div>
      )}
    </Card>
  );
}
