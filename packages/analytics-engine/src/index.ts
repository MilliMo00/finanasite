/**
 * Analytics engine: SaaS metrics (Phase 4) and forecasting (Phase 3). Every metric returns
 * `{ status: 'insufficient_data' }` instead of a misleading number when inputs are missing.
 */
export type MetricResult<T = string> =
  | { status: 'ok'; value: T }
  | { status: 'insufficient_data'; reason: string };

export const insufficient = (reason: string): MetricResult<never> => ({ status: 'insufficient_data', reason });

export * from './forecast';
export * from './saas';
