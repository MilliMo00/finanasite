import { useLocation } from 'react-router';
import { Hammer } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader } from '@/components/ui';
import { moduleByPath } from '@/lib/navigation';
import { t } from '@/lib/i18n';

/** Honest placeholder for modules scheduled in a later phase — no sample or fake data. */
export function ModulePlaceholder() {
  const { pathname } = useLocation();
  const mod = moduleByPath(pathname);
  if (!mod) return null;
  return (
    <>
      <PageHeader title={mod.label} description={mod.description} actions={<Badge tone="brand">{t('Phase')} {mod.phase}</Badge>} />
      <Card>
        <EmptyState
          icon={<Hammer className="size-6" />}
          title={t('This module is being built')}
          description={t('{0} is scheduled for Phase {1}. The database tables it needs already exist, so nothing you enter elsewhere will need to be migrated.', { 0: mod.label, 1: mod.phase })}
        />
      </Card>
    </>
  );
}
