import { DropdownMenu as M } from 'radix-ui';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';

export function RowMenu({ items }: { items: Array<{ label: string; onSelect: () => void; danger?: boolean; hidden?: boolean }> }) {
  const visible = items.filter((i) => !i.hidden);
  if (!visible.length) return null;
  return (
    <M.Root>
      <M.Trigger className="rounded-md p-1 text-ink-faint hover:bg-surface-muted hover:text-ink" aria-label={t('Row actions')}>
        <MoreHorizontal className="size-4" />
      </M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} className="z-50 min-w-40 rounded-xl border border-border bg-surface p-1 shadow-pop">
          {visible.map((i) => (
            <M.Item key={i.label} onSelect={i.onSelect}
              className={cn('cursor-pointer rounded-lg px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-muted', i.danger ? 'text-negative' : 'text-ink')}>
              {i.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
