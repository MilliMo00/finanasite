import { useState, type ReactNode } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { Card, CardHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';

export interface TableView {
  columns: Array<{ key: string; label: string; numeric?: boolean; format?: (v: unknown) => string }>;
  rows: ReadonlyArray<object>;
}

/** Card with title, legend, and a chart ⇄ table toggle (accessibility relief). */
export function ChartFrame({ title, tip, description, legend, table, children, empty }: {
  title: string;
  tip?: string;
  description?: ReactNode;
  legend?: Array<{ label: string; color: string }>;
  table?: TableView;
  children: ReactNode;
  empty?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={title}
        tip={tip}
        description={description}
        actions={
          table && !empty ? (
            <button
              onClick={() => setAsTable(!asTable)}
              className="rounded-md p-1.5 text-ink-faint hover:bg-surface-muted hover:text-ink"
              aria-label={asTable ? t('Show chart') : t('Show as table')}
              title={asTable ? t('Show chart') : t('Show as table')}
            >
              {asTable ? <BarChart3 className="size-4" /> : <Table2 className="size-4" />}
            </button>
          ) : undefined
        }
      />
      {empty ? (
        <div className="flex flex-1 items-center justify-center px-5 py-12 text-center text-[13px] text-ink-subtle">{empty}</div>
      ) : asTable && table ? (
        <div className="max-h-80 overflow-y-auto">
          <Table>
            <THead><tr>{table.columns.map((c) => <Th key={c.key} numeric={c.numeric}>{c.label}</Th>)}</tr></THead>
            <TBody>
              {table.rows.map((row, i) => {
                const r = row as Record<string, unknown>;
                return <Tr key={i}>{table.columns.map((c) => <Td key={c.key} numeric={c.numeric}>{c.format ? c.format(r[c.key]) : String(r[c.key] ?? '')}</Td>)}</Tr>;
              })}
            </TBody>
          </Table>
        </div>
      ) : (
        <div className="px-3 pb-4 pt-3">
          {legend && legend.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-4 px-2 text-[12.5px] text-ink-muted">
              {legend.map((l) => (
                <span key={l.label} className="inline-flex items-center gap-1.5">
                  <span className={cn('inline-block size-2.5 rounded-sm')} style={{ background: l.color }} /> {l.label}
                </span>
              ))}
            </div>
          )}
          {children}
        </div>
      )}
    </Card>
  );
}
