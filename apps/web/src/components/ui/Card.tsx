import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { InfoTip } from './Tooltip';

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-card border border-border bg-surface shadow-card', className)} {...p} />;
}

export function CardHeader({ title, description, tip, actions }: { title: ReactNode; description?: ReactNode; tip?: string; actions?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
      <div className="min-w-0">
        <h3 className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
          {title}
          {tip && <InfoTip>{tip}</InfoTip>}
        </h3>
        {description && <p className="mt-0.5 text-[13px] text-ink-subtle">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...p} />;
}
