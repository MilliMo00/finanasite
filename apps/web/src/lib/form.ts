import { useState } from 'react';
import { ApiError } from './api';
import { t, tServer } from '@/lib/i18n';

/** Minimal form state: values, field setters and server-side field errors. */
export function useFormState<T extends Record<string, unknown>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const set = <K extends keyof T>(k: K, v: T[K]) => setValues((s) => ({ ...s, [k]: v }));
  const bind = (k: keyof T) => ({
    value: (values[k] ?? '') as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(k, e.target.value as T[keyof T]),
  });
  return { values, setValues, set, bind, reset: () => setValues(initial) };
}

export function fieldErrors(err: unknown): Record<string, string[] | undefined> {
  if (!(err instanceof ApiError) || !err.details) return {};
  return Object.fromEntries(Object.entries(err.details).map(([k, v]) => [k, v?.map(tServer)]));
}

/** A general (non-field) error message, if any. */
export function formError(err: unknown): string | null {
  if (!err) return null;
  if (err instanceof ApiError) {
    if (err.details && Object.keys(err.details).length) return err.code === 'validation_error' ? t("Please fix the highlighted fields.") : tServer(err.message);
    return tServer(err.message);
  }
  return t("Something went wrong. Please try again.");
}

/** Empty strings → null so optional fields clear on the server. */
export function clean<T extends Record<string, unknown>>(v: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) out[k] = val === '' ? null : val;
  return out as T;
}

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
