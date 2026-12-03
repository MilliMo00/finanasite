import type { ReactNode } from 'react';
import { Tabs as T } from 'radix-ui';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';

export function Tabs({ value, onValueChange, tabs, children }: {
  value: string;
  onValueChange: (v: string) => void;
  tabs: Array<{ value: string; label: ReactNode }>;
  children: ReactNode;
}) {
  return (
    <T.Root value={value} onValueChange={onValueChange}>
      <T.List className="mb-5 flex gap-1 overflow-x-auto border-b border-border" aria-label={t('Sections')}>
        {tabs.map((tt) => (
          <T.Trigger
            key={tt.value}
            value={tt.value}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-[13.5px] font-medium text-ink-subtle transition-colors hover:text-ink',
              'data-[state=active]:border-brand-600 data-[state=active]:text-ink',
            )}
          >
            {tt.label}
          </T.Trigger>
        ))}
      </T.List>
      {children}
    </T.Root>
  );
}
export const TabPanel = T.Content;
