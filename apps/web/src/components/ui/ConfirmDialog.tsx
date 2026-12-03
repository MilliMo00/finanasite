import type { ReactNode } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Alert } from './misc';
import { t } from '@/lib/i18n';

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = 'Delete', tone = 'danger', onConfirm, loading, error }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
  loading?: boolean;
  error?: string | null;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
          <Button variant={tone} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      <div className="space-y-3 text-[13.5px] text-ink-muted">
        {error && <Alert>{error}</Alert>}
        <div>{description}</div>
      </div>
    </Dialog>
  );
}
