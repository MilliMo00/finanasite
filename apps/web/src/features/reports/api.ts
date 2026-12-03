import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { qs } from '@/features/finance/api';

export type RowKind = 'section' | 'line' | 'subtotal' | 'total' | 'percent';
export interface StatementRow { key: string; kind: RowKind; label: string; values: Array<string | null>; total: string | null }
export interface Statement { from: string; to: string; months: string[]; rows: StatementRow[] }
export interface ComparisonRow { key: string; kind: RowKind; label: string; a: string | null; b: string | null; change: string | null; changePct: string | null }
export interface Comparison { a: { from: string; to: string; months: number }; b: { from: string; to: string; months: number }; rows: ComparisonRow[] }
export type AlertLevel = 'critical' | 'warning' | 'info';
export interface FinAlert { code: string; level: AlertLevel; params: Record<string, string | number>; link: string }

export const usePnl = (r: { from: string; to: string }) =>
  useQuery({ queryKey: ['reports', 'pnl', r], queryFn: () => api.get<Statement>(`/reports/pnl${qs(r)}`), placeholderData: keepPreviousData });
export const useCashFlow = (r: { from: string; to: string }) =>
  useQuery({ queryKey: ['reports', 'cashflow', r], queryFn: () => api.get<Statement>(`/reports/cashflow${qs(r)}`), placeholderData: keepPreviousData });
export const useCompare = (r: { aFrom: string; aTo: string; bFrom: string; bTo: string }) =>
  useQuery({ queryKey: ['reports', 'compare', r], queryFn: () => api.get<Comparison>(`/reports/compare${qs(r)}`), placeholderData: keepPreviousData });
export const useAlerts = () => useQuery({ queryKey: ['alerts'], queryFn: () => api.get<{ alerts: FinAlert[] }>('/alerts') });
