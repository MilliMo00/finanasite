import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { enumLabel } from '@/lib/i18n';

type Tone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info' | 'brand';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-muted text-ink-muted ring-border',
  positive: 'bg-positive-soft text-positive ring-positive/20',
  negative: 'bg-negative-soft text-negative ring-negative/20',
  warning: 'bg-warning-soft text-warning ring-warning/20',
  info: 'bg-info-soft text-info ring-info/20',
  brand: 'bg-brand-50 text-brand-700 ring-brand-500/20',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone], className)}>
      {children}
    </span>
  );
}

/** Consistent colour for every status enum in the app. */
const STATUS_TONES: Record<string, Tone> = {
  completed: 'positive', paid: 'positive', active: 'positive', connected: 'positive', confirmed: 'positive', settled: 'positive', approved: 'info',
  pending: 'warning', due: 'warning', trial: 'info', trialing: 'info', confirming: 'info', planned: 'neutral', expected: 'neutral', draft: 'neutral', lead: 'neutral',
  past_due: 'warning', paused: 'warning', partially_refunded: 'warning', unsettled: 'warning',
  failed: 'negative', refunded: 'negative', cancelled: 'neutral', churned: 'negative', sync_error: 'negative', expired: 'neutral', void: 'neutral',
  not_connected: 'neutral',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONES[status] ?? 'neutral'}>{label ?? enumLabel(status)}</Badge>;
}
