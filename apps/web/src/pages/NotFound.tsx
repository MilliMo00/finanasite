import { Link } from 'react-router';
import { Button, Card, EmptyState } from '@/components/ui';
import { t } from '@/lib/i18n';

export function NotFound() {
  return (
    <Card>
      <EmptyState
        title={t('Page not found')}
        description={t('This page doesn\'t exist.')}
        action={<Link to="/"><Button variant="secondary">{t('Back to Overview')}</Button></Link>}
      />
    </Card>
  );
}
