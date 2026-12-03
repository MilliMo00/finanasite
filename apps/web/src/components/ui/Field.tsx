import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { InfoTip } from './Tooltip';

const control =
  'w-full rounded-lg border border-border bg-surface px-3 text-sm text-ink placeholder:text-ink-faint shadow-xs ' +
  'transition-colors focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 ' +
  'disabled:bg-surface-muted disabled:text-ink-subtle aria-invalid:border-negative aria-invalid:focus:ring-negative-soft';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(control, 'h-9', className)} {...p} />
));
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn(control, 'h-9 pr-8', className)} {...p} />
));
Select.displayName = 'Select';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(control, 'py-2 min-h-20', className)} {...p} />
));
Textarea.displayName = 'Textarea';

/** Label + control + hint/error. The child receives id / aria-invalid through render prop. */
export function Field({
  label, hint, error, tip, required, className, children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | string[];
  tip?: string;
  required?: boolean;
  className?: string;
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const msg = Array.isArray(error) ? error[0] : error;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="flex items-center gap-1 text-[13px] font-medium text-ink">
        {label}
        {required && <span className="text-negative">*</span>}
        {tip && <InfoTip>{tip}</InfoTip>}
      </label>
      {children({ id, 'aria-invalid': msg ? true : undefined, 'aria-describedby': msg || hint ? `${id}-d` : undefined })}
      {msg ? (
        <p id={`${id}-d`} className="text-xs text-negative">{msg}</p>
      ) : hint ? (
        <p id={`${id}-d`} className="text-xs text-ink-subtle">{hint}</p>
      ) : null}
    </div>
  );
}
