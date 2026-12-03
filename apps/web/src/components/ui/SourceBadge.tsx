import { RECORD_SOURCE_LABELS, type RecordSource } from '@metra/shared';
import { Badge } from './Badge';

/** Where a record came from. Manual entries stay quiet; imports/integrations are flagged. */
export function SourceBadge({ source }: { source: string }) {
  if (source === 'manual') return null;
  return <Badge tone={source === 'csv_import' ? 'info' : 'brand'}>{RECORD_SOURCE_LABELS[source as RecordSource] ?? source}</Badge>;
}
