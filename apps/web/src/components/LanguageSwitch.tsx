import { Languages } from 'lucide-react';
import { cn } from '@/lib/cn';
import { LOCALES, locale, setLocale, t } from '@/lib/i18n';

/** EN / RU toggle. Switching reloads the page so every label is re-rendered in the new language. */
export function LanguageSwitch({ className }: { className?: string }) {
  return (
    <div role="group" aria-label={t('Language')} className={cn('inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5', className)}>
      <Languages className="mx-1 size-3.5 text-ink-faint" aria-hidden />
      {LOCALES.map((l) => (
        <button key={l.code} type="button" title={l.label} aria-pressed={locale === l.code} onClick={() => setLocale(l.code)}
          className={cn('rounded-md px-2 py-0.5 text-[11.5px] font-semibold uppercase transition-colors',
            locale === l.code ? 'bg-ink text-surface' : 'text-ink-subtle hover:bg-surface-muted hover:text-ink')}>
          {l.code}
        </button>
      ))}
    </div>
  );
}
