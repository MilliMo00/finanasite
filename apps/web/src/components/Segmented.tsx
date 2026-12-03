import { cn } from '@/lib/cn';

/** Single-choice button group (radio semantics). */
export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-lg border border-border bg-surface p-0.5">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cn('whitespace-nowrap rounded-md px-3 py-1 text-[13px] font-medium transition-colors', o.value === value ? 'bg-brand-600 text-white' : 'text-ink-muted hover:text-ink')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
