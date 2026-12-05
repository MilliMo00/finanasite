import { PAYMENT_METHODS } from '@metra/shared';
import { Field, Input, Select } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import type { Reference } from './api';
import { t, enumLabel, tName } from '@/lib/i18n';

type Err = Record<string, string[] | undefined>;

export function CurrencyField({ ref_, value, onChange, error, label = 'Currency', kinds }: {
  ref_: Reference | undefined; value: string; onChange: (v: string) => void; error?: string[]; label?: string; kinds?: Array<'fiat' | 'crypto'>;
}) {
  const assets = (ref_?.assets ?? []).filter((a) => a.isActive && (!kinds || kinds.includes(a.kind)));
  return (
    <Field label={t(label)} error={error} required>
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
          {assets.map((a) => <option key={a.id} value={a.code}>{a.code} — {a.name}</option>)}
        </Select>
      )}
    </Field>
  );
}

/** Exchange-rate field, shown only for non-USD amounts, with a live USD preview. */
export function FxField({ currency, amount, value, onChange, error }: { currency: string; amount: string; value: string; onChange: (v: string) => void; error?: string[] }) {
  if (currency === 'USD') return null;
  const usd = value && amount ? Number(amount) * Number(value) : null;
  return (
    <Field
      label={t('Rate: USD per 1 {0}', { 0: currency })}
      tip={t('The exchange rate on the transaction date. The original amount is kept; the USD value is used in reports. Leave empty to use the latest stored rate on or before that date.')}
      error={error}
      hint={usd !== null && Number.isFinite(usd) ? `≈ ${formatMoney(usd)}` : t('Leave empty to use the stored rate')}
    >
      {(p) => <Input {...p} inputMode="decimal" placeholder={t('Auto')} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

export function AccountField({ ref_, value, onChange, error, currency, label = 'Account', onCurrency }: {
  ref_: Reference | undefined; value: string; onChange: (v: string) => void; error?: string[]; currency?: string; label?: string;
  /** When given, every account can be picked: choosing one in another currency switches the amount to that currency. */
  onCurrency?: (currency: string, accountId: string) => void;
}) {
  const accounts = (ref_?.accounts ?? []).filter((a) => a.isActive || a.id === value);
  const pick = (id: string) => {
    const a = accounts.find((x) => x.id === id);
    if (a && onCurrency && currency && a.currency !== currency) onCurrency(a.currency, id);
    else onChange(id);
  };
  return (
    <Field label={t(label)} error={error}
      tip={onCurrency
        ? t('Where the money went in or out. Used to compute account balances. If the account holds another currency (e.g. USDT), the amount is entered in that currency.')
        : t('Where the money went in or out. Used to compute account balances. The account currency must match.')}>
      {(p) => (
        <Select {...p} value={value} onChange={(e) => pick(e.target.value)}>
          <option value="">{t('— Not linked —')}</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id} disabled={!onCurrency && !!currency && a.currency !== currency}>
              {a.name.includes(`(${a.currency})`) ? a.name : `${a.name} (${a.currency})`}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

export function PaymentMethodField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string[] }) {
  return (
    <Field label={t('Payment method')} error={error}>
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{enumLabel(m)}</option>)}
        </Select>
      )}
    </Field>
  );
}

export function ExpenseCategoryFields({ ref_, categoryId, subcategoryId, onChange, errors }: {
  ref_: Reference | undefined; categoryId: string; subcategoryId: string;
  onChange: (categoryId: string, subcategoryId: string) => void; errors: Err;
}) {
  const cats = (ref_?.categories ?? []).filter((c) => c.kind === 'expense');
  const tops = cats.filter((c) => !c.parentId && (!c.isArchived || c.id === categoryId));
  const subs = cats.filter((c) => c.parentId === categoryId && (!c.isArchived || c.id === subcategoryId));
  return (
    <>
      <Field label={t('Category')} error={errors.categoryId}>
        {(p) => (
          <Select {...p} value={categoryId} onChange={(e) => onChange(e.target.value, '')}>
            <option value="">{t('— Uncategorized —')}</option>
            {tops.map((c) => <option key={c.id} value={c.id}>{tName(c.name)}</option>)}
          </Select>
        )}
      </Field>
      <Field label={t('Subcategory')} error={errors.subcategoryId}>
        {(p) => (
          <Select {...p} value={subcategoryId} disabled={!subs.length} onChange={(e) => onChange(categoryId, e.target.value)}>
            <option value="">—</option>
            {subs.map((c) => <option key={c.id} value={c.id}>{tName(c.name)}</option>)}
          </Select>
        )}
      </Field>
    </>
  );
}

export function SimpleSelect({ label, value, onChange, options, error, placeholder = '—', tip }: {
  label: string; value: string; onChange: (v: string) => void; options: Array<{ id: string; name: string }>; error?: string[]; placeholder?: string; tip?: string;
}) {
  return (
    <Field label={label} error={error} tip={tip}>
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{placeholder}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{tName(o.name)}</option>)}
        </Select>
      )}
    </Field>
  );
}
