import { describe, expect, it } from 'vitest';
import { normalizeAmount, normalizeDate, parseCsv } from '../src/csv';
import { bucketKeys, changePercent, previousPeriod, resolvePeriod } from '../src/period';

describe('csv', () => {
  it('parses quotes, escaped quotes, CRLF and blank lines', () => {
    const { headers, rows } = parseCsv('﻿Date,Description,Amount\r\n2025-01-02,"Hosting, ""pro""",10.5\r\n\r\n2025-01-03,"multi\nline",3\n');
    expect(headers).toEqual(['Date', 'Description', 'Amount']);
    expect(rows).toEqual([['2025-01-02', 'Hosting, "pro"', '10.5'], ['2025-01-03', 'multi\nline', '3']]);
  });
  it('detects semicolon delimiter', () => {
    expect(parseCsv('a;b\n1;2').rows).toEqual([['1', '2']]);
  });
  it('normalizes amounts', () => {
    expect(normalizeAmount('$1,234.56')).toBe('1234.56');
    expect(normalizeAmount('1 234,56')).toBe('1234.56');
    expect(normalizeAmount('1.234,56 EUR')).toBe('1234.56');
    expect(normalizeAmount('(12.00)')).toBe('-12.00');
    expect(normalizeAmount('12,5')).toBe('12.5');
    expect(normalizeAmount('abc')).toBeNull();
  });
  it('normalizes dates and rejects impossible ones', () => {
    expect(normalizeDate('2025-02-03')).toBe('2025-02-03');
    expect(normalizeDate('03.02.2025')).toBe('2025-02-03');
    expect(normalizeDate('02/03/2025')).toBe('2025-02-03');
    expect(normalizeDate('2025-02-30')).toBeNull();
  });
});

describe('period', () => {
  it('resolves presets inclusively', () => {
    expect(resolvePeriod('7d', '2025-03-10')).toEqual({ from: '2025-03-04', to: '2025-03-10' });
    expect(resolvePeriod('3m', '2025-03-10')).toEqual({ from: '2024-12-11', to: '2025-03-10' });
  });
  it('computes the previous period of equal length', () => {
    expect(previousPeriod({ from: '2025-03-04', to: '2025-03-10' })).toEqual({ from: '2025-02-25', to: '2025-03-03' });
    // "This month" compares with the same days of last month; a whole month with the whole month before.
    expect(resolvePeriod('month', '2025-03-10')).toEqual({ from: '2025-03-01', to: '2025-03-10' });
    expect(previousPeriod({ from: '2025-03-01', to: '2025-03-10' })).toEqual({ from: '2025-02-01', to: '2025-02-10' });
    expect(previousPeriod({ from: '2025-03-01', to: '2025-03-31' })).toEqual({ from: '2025-02-01', to: '2025-02-28' });
    expect(previousPeriod({ from: '2025-02-01', to: '2025-02-28' })).toEqual({ from: '2025-01-01', to: '2025-01-31' });
    expect(previousPeriod({ from: '2025-03-01', to: '2025-03-30' })).toEqual({ from: '2025-02-01', to: '2025-02-28' });
  });
  it('builds month buckets', () => {
    expect(bucketKeys({ from: '2025-01-15', to: '2025-03-02' }, 'month')).toEqual(['2025-01-01', '2025-02-01', '2025-03-01']);
  });
  it('change percent is null on zero base', () => {
    expect(changePercent(10, 0)).toBeNull();
    expect(changePercent(-5, -10)).toBe(50);
  });
});
