import { Button, Field, Input, Select } from '@/components/ui';
import type { Reference } from '@/features/finance/api';
import { t } from '@/lib/i18n';

/** Vendor picker with inline "add new vendor". */
export function VendorField({ ref_, vendorId, vendorName, onChange, errors }: {
  ref_: Reference | undefined; vendorId: string; vendorName: string; onChange: (vendorId: string, vendorName: string) => void;
  errors: Record<string, string[] | undefined>;
}) {
  if (vendorId === '__new') {
    return (
      <Field label={t('New vendor name')} error={errors.vendorName}>
        {(p) => (
          <div className="flex gap-2">
            <Input {...p} autoFocus value={vendorName} onChange={(e) => onChange('__new', e.target.value)} />
            <Button variant="ghost" size="sm" className="h-9" onClick={() => onChange('', '')}>{t('Cancel')}</Button>
          </div>
        )}
      </Field>
    );
  }
  return (
    <Field label={t('Vendor')} error={errors.vendorId}>
      {(p) => (
        <Select {...p} value={vendorId} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">—</option>
          {(ref_?.vendors ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          <option value="__new">{t('+ Add new vendor…')}</option>
        </Select>
      )}
    </Field>
  );
}
