import { useState } from 'react';
import { CheckCircle2, FileUp, Upload } from 'lucide-react';
import { IMPORT_FIELDS, type ImportEntity } from '@metra/shared';
import { Alert, Badge, Button, Dialog, Field, Select, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { api } from '@/lib/api';
import { formError } from '@/lib/form';
import { useFinanceMutation } from '@/features/finance/api';
import { t, count } from '@/lib/i18n';

interface RowResult { row: number; status: 'ok' | 'duplicate' | 'error'; message?: string; summary: { date?: string; description?: string; amount?: string; currency?: string } }
interface ImportResult { batchId: string | null; committed: boolean; totals: { rows: number; ok: number; duplicates: number; errors: number }; results: RowResult[] }

/** Read just the header row client-side for column mapping (full parsing happens on the server). */
function readHeaders(text: string): string[] {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].reduce((b, d) => (first.split(d).length > first.split(b).length ? d : b), ',');
  const out: string[] = [];
  let cur = '', q = false;
  for (const ch of first) {
    if (ch === '"') q = !q;
    else if (ch === delim && !q) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function autoMap(entity: ImportEntity, headers: string[]) {
  const norm = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, ' ').trim();
  const mapping: Record<string, string> = {};
  for (const f of IMPORT_FIELDS[entity]) {
    const h = headers.find((x) => f.aliases.includes(norm(x)) || norm(x) === norm(f.label));
    if (h && !Object.values(mapping).includes(h)) mapping[f.field] = h;
  }
  return mapping;
}

export function ImportDialog({ open, onOpenChange, entity }: { open: boolean; onOpenChange: (o: boolean) => void; entity: ImportEntity }) {
  const [file, setFile] = useState<{ name: string; text: string; headers: string[] } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const label = entity === 'income' ? 'income' : 'expenses';

  const previewM = useFinanceMutation(() => api.post<ImportResult>('/imports/preview', { entityType: entity, csv: file!.text, mapping, fileName: file!.name }));
  const commitM = useFinanceMutation(() => api.post<ImportResult>('/imports/commit', { entityType: entity, csv: file!.text, mapping, fileName: file!.name }));

  const reset = () => { setFile(null); setMapping({}); setPreview(null); setDone(null); previewM.reset(); commitM.reset(); };
  const close = (o: boolean) => { if (!o) reset(); onOpenChange(o); };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    const headers = readHeaders(text);
    setFile({ name: f.name, text, headers });
    setMapping(autoMap(entity, headers));
    setPreview(null);
  };

  const fields = IMPORT_FIELDS[entity];
  const missingRequired = fields.filter((f) => f.required && !mapping[f.field]);

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      size="lg"
      title={t('Import {0} from CSV', { 0: label })}
      description={t('Rows already imported are detected and skipped, so importing the same file twice never creates duplicates.')}
      footer={
        done ? <Button onClick={() => close(false)}>{t('Done')}</Button> : (
          <>
            <Button variant="secondary" onClick={() => close(false)}>{t('Cancel')}</Button>
            {preview ? (
              <Button loading={commitM.isPending} disabled={!preview.totals.ok}
                onClick={() => commitM.mutate(undefined, { onSuccess: (r) => setDone(r) })}>
                {t('Import')} {count(preview.totals.ok, 'row', 'rows')}
              </Button>
            ) : (
              <Button loading={previewM.isPending} disabled={!file || missingRequired.length > 0}
                onClick={() => previewM.mutate(undefined, { onSuccess: (r) => setPreview(r) })}>
                {t('Check file')}
              </Button>
            )}
          </>
        )
      }
    >
      {done ? (
        <div className="flex flex-col items-center py-6 text-center">
          <CheckCircle2 className="mb-3 size-10 text-positive" />
          <div className="text-[15px] font-semibold">{t('Imported')} {count(done.totals.ok, 'row', 'rows')}</div>
          <p className="mt-1 text-[13px] text-ink-subtle">{done.totals.duplicates} {t('duplicates skipped ·')} {done.totals.errors} {t('rows with errors not imported')}</p>
        </div>
      ) : (
        <div className="space-y-5">
          {(formError(previewM.error) || formError(commitM.error)) && <Alert>{formError(previewM.error) ?? formError(commitM.error)}</Alert>}
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border-strong px-6 py-6 text-center hover:bg-surface-muted/60">
            <FileUp className="mb-2 size-6 text-ink-subtle" />
            <span className="text-[13.5px] font-medium">{file ? file.name : t('Choose a CSV file')}</span>
            <span className="mt-0.5 text-xs text-ink-subtle">{t('Comma, semicolon or tab separated · first row must be column names')}</span>
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          </label>

          {file && !preview && (
            <div>
              <h4 className="mb-2 text-[13px] font-semibold">{t('Match columns')}</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                {fields.map((f) => (
                  <Field key={f.field} label={f.label} required={f.required}>
                    {(p) => (
                      <Select {...p} value={mapping[f.field] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.field]: e.target.value })}>
                        <option value="">{t('— Skip —')}</option>
                        {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                      </Select>
                    )}
                  </Field>
                ))}
              </div>
              <p className="mt-3 text-xs text-ink-subtle">
                {t('Without an ID column, a fingerprint of each row is used to detect duplicates. Category, product and department values must match existing names.')}
                {entity === 'expenses' && t('Negative amounts (bank exports) are imported as positive expenses.')}
              </p>
            </div>
          )}

          {preview && (
            <div>
              <div className="mb-3 flex flex-wrap gap-2">
                <Badge tone="positive">{preview.totals.ok} {t('ready')}</Badge>
                <Badge tone="neutral">{preview.totals.duplicates} {t('duplicates')}</Badge>
                <Badge tone={preview.totals.errors ? 'negative' : 'neutral'}>{preview.totals.errors} {t('errors')}</Badge>
                <button className="ml-auto text-xs text-brand-700 hover:underline" onClick={() => setPreview(null)}>
                  <Upload className="mr-1 inline size-3" />{t('Change mapping')}
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
                <Table>
                  <THead><tr><Th>{t('Row')}</Th><Th>{t('Date')}</Th><Th>{t('Description')}</Th><Th numeric>{t('Amount')}</Th><Th>{t('Result')}</Th></tr></THead>
                  <TBody>
                    {preview.results.map((r) => (
                      <Tr key={r.row}>
                        <Td className="text-ink-subtle">{r.row}</Td>
                        <Td className="whitespace-nowrap">{r.summary.date}</Td>
                        <Td className="max-w-52 truncate">{r.summary.description}</Td>
                        <Td numeric>{r.summary.amount} {r.summary.currency}</Td>
                        <Td>
                          <Badge tone={r.status === 'ok' ? 'positive' : r.status === 'duplicate' ? 'neutral' : 'negative'}>
                            {r.status === 'ok' ? t('Ready') : r.status === 'duplicate' ? t('Duplicate') : t('Error')}
                          </Badge>
                          {r.message && <div className="mt-0.5 text-xs text-ink-subtle">{r.message}</div>}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
