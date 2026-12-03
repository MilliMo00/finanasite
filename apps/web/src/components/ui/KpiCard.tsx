import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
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
}

export function KpiCard({ label, explanation, value, insufficientData, change, icon, footnote }: KpiCardProps) {
  const good = change ? (change.goodWhen === 'down' ? change.value <= 0 : change.value >= 0) : true;
  return (
    <Card className="p-5">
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
      </div>
    </Card>
  );
}
