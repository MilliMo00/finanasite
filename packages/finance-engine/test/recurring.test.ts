import { describe, expect, it } from 'vitest';
import { annualEquivalent, monthlyEquivalent, nextDate, occurrencesBetween } from '../src/recurring';
import { addMonths } from '../src/dates';

describe('dates', () => {
  it('clamps month ends', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });
});

describe('recurring schedule', () => {
  it('keeps the anchor day across short months', () => {
    expect(occurrencesBetween('2025-01-31', { interval: 'monthly' }, '2025-01-01', '2025-04-30')).toEqual([
      '2025-01-31',
      '2025-02-28',
      '2025-03-31',
      '2025-04-30',
    ]);
  });
  it('respects window and end date', () => {
    expect(
      occurrencesBetween('2025-01-01', { interval: 'weekly' }, '2025-01-10', '2025-02-28', '2025-01-29'),
    ).toEqual(['2025-01-15', '2025-01-22', '2025-01-29']);
  });
  it('supports custom day intervals', () => {
    expect(nextDate('2025-01-01', { interval: 'custom', customDays: 10 })).toBe('2025-01-11');
    expect(() => nextDate('2025-01-01', { interval: 'custom', customDays: 0 })).toThrow();
  });
  it('normalises to monthly / annual cost', () => {
    expect(monthlyEquivalent('300', { interval: 'quarterly' }).toString()).toBe('100');
    expect(annualEquivalent('120', { interval: 'annually' }).toString()).toBe('120');
    expect(monthlyEquivalent('12', { interval: 'weekly' }).toString()).toBe('52');
  });
});

import { firstOnOrAfter } from '../src/recurring';
describe('firstOnOrAfter', () => {
  it('finds the next schedule date keeping the anchor day', () => {
    expect(firstOnOrAfter('2025-01-31', { interval: 'monthly' }, '2025-03-05')).toBe('2025-03-31');
    expect(firstOnOrAfter('2025-01-31', { interval: 'monthly' }, '2025-01-31')).toBe('2025-01-31');
    expect(firstOnOrAfter('2025-01-01', { interval: 'monthly' }, '2025-06-02', '2025-06-01')).toBeNull();
  });
});
