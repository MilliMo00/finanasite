import type { ReactNode } from 'react';
import { Tooltip as T } from 'radix-ui';
import { Info } from 'lucide-react';
import { t } from '@/lib/i18n';

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <T.Provider delayDuration={150}>{children}</T.Provider>;
}

export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className="z-50 max-w-72 rounded-lg bg-ink px-3 py-2 text-[12.5px] leading-5 text-white shadow-pop"
        >
          {content}
          <T.Arrow className="fill-ink" />
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

/** Small ⓘ icon explaining a term in plain language. */
export function InfoTip({ children, label = t("What does this mean?") }: { children: ReactNode; label?: string }) {
  return (
    <Tooltip content={children}>
      <button type="button" aria-label={label} className="inline-flex text-ink-faint hover:text-ink-muted">
        <Info className="size-3.5" />
      </button>
    </Tooltip>
  );
}
