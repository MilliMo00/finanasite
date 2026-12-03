/**
 * Minimal i18n. English source strings are the keys (gettext style): `t('Add partner')`.
 * A missing translation falls back to English, so nothing ever renders blank.
 * Placeholders: `t('Paid {0} of {1}', { 0: a, 1: b })`.
 *
 * The locale is read once at start-up (localStorage, else the browser language). Changing it
 * reloads the page, so module-level labels (navigation, table columns) are translated too.
 */
import { enumLabel as baseEnumLabel } from '@metra/shared';
import { ru } from '@/locales/ru';

export type Locale = 'en' | 'ru';
export const LOCALES: Array<{ code: Locale; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Русский' },
];
const STORAGE_KEY = 'metra.locale';

function detect(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'ru') return saved;
  } catch { /* storage unavailable */ }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

export const locale: Locale = detect();
/** BCP-47 tag for Intl formatting. */
export const intlLocale = locale === 'ru' ? 'ru-RU' : 'en-US';
const dict: Record<string, string> = locale === 'ru' ? ru : {};
if (typeof document !== 'undefined') document.documentElement.lang = locale;

export function t(text: string, vars?: Record<string | number, unknown>): string {
  const out = dict[text] ?? text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m)) : out;
}

/** Russian plural forms: one (1, 21), few (2–4, 22–24), many (5–20, 25…). English uses one/many. */
export function plural(n: number, forms: { one: string; few?: string; many: string }): string {
  const abs = Math.abs(n);
  if (locale !== 'ru') return abs === 1 ? forms.one : forms.many;
  const d10 = abs % 10, d100 = abs % 100;
  if (d10 === 1 && d100 !== 11) return forms.one;
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return forms.few ?? forms.many;
  return forms.many;
}

/**
 * Translate a message that came from the API. Exact keys first; then keys with `{name}`
 * placeholders are matched as patterns, e.g. "{name} holds {currency}" ↔ "Bank holds EUR".
 */
let patterns: Array<{ re: RegExp; names: string[]; out: string }> | null = null;
export function tServer(message: string): string {
  if (dict[message] || locale === 'en') return t(message);
  patterns ??= Object.entries(dict).filter(([k]) => /\{\w+\}/.test(k)).map(([k, out]) => {
    const names: string[] = [];
    const src = k.split(/(\{\w+\})/).map((part) => {
      const m = part.match(/^\{(\w+)\}$/);
      if (m) { names.push(m[1]!); return '(.+?)'; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    return { re: new RegExp(`^${src}$`), names, out };
  });
  for (const p of patterns) {
    const m = message.match(p.re);
    if (m) return p.out.replace(/\{(\w+)\}/g, (x, n: string) => { const i = p.names.indexOf(n); if (i < 0) return x; const v = m[i + 1]!; return dict[v] ?? dict[baseEnumLabel(v)] ?? v; });
  }
  return message;
}

/**
 * Display a stored name (category, department, labels the API composes) in the UI language.
 * Default reference data is seeded in English; user-entered names pass through unchanged.
 */
export const tName = <T extends string | null | undefined>(name: T): T => (name ? (t(name) as T) : name);

/** "3 payments" / "3 платежа": number + noun in the right plural form. Dictionary keys: one, many, "many (few)". */
export const count = (n: number, one: string, many: string): string =>
  `${n} ${plural(n, { one: t(one), few: t(`${many} (few)`), many: t(many) })}`;

export const enumLabel = (value: string): string => t(baseEnumLabel(value));

export function setLocale(next: Locale) {
  if (next === locale) return;
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  window.location.reload();
}
