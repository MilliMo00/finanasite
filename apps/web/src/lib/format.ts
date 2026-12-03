/** Formatting helpers. Amounts arrive from the API as decimal strings. */
import { intlLocale } from '@/lib/i18n';

const moneyFmt = new Map<string, Intl.NumberFormat>();

export function formatMoney(value: string | number | null | undefined, currency = 'USD', opts: { compact?: boolean } = {}) {
  if (value === null || value === undefined || value === '') return '—';
  const key = `${currency}-${opts.compact ? 'c' : 'f'}`;
  let fmt = moneyFmt.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(intlLocale, {
        style: 'currency',
        currency,
        notation: opts.compact ? 'compact' : 'standard',
        maximumFractionDigits: opts.compact ? 1 : 2,
      });
    } catch {
      // Non-ISO codes (USDT, BTC…): plain number + code.
      fmt = new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 8 });
    }
    moneyFmt.set(key, fmt);
  }
  const s = fmt.format(Number(value));
  return fmt.resolvedOptions().style === 'currency' ? s : `${s} ${currency}`;
}

export function formatPercent(value: number | string | null | undefined, digits = 1) {
  if (value === null || value === undefined) return '—';
  return `${Number(value).toFixed(digits)}%`;
}

export function formatDate(value: string | Date | null | undefined) {
  if (!value) return '—';
  const d = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00') : new Date(value);
  return d.toLocaleDateString(intlLocale, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString(intlLocale, { dateStyle: 'medium', timeStyle: 'short' });
}
