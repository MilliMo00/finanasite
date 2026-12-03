import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button';
import { t } from '@/lib/i18n';

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between border-t border-border px-4 py-3 text-[13px] text-ink-subtle">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} {t('of')} {total}
      </span>
      <div className="flex gap-1">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('Previous page')}><ChevronLeft className="size-4" /></Button>
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('Next page')}><ChevronRight className="size-4" /></Button>
      </div>
    </div>
  );
}
