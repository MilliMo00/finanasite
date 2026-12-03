import { describe, expect, it } from 'vitest';
import { convert, percent, sum, toMoneyString } from '../src/money';

describe('money', () => {
  it('sums without float error', () => {
    expect(sum(['0.1', '0.2']).toString()).toBe('0.3');
    expect(toMoneyString(sum([0.1, 0.2, '1000000.005']))).toBe('1000000.30');
  });
  it('converts with exchange rate', () => {
    expect(convert('0.015', '64250.5').toFixed(4)).toBe('963.7575');
  });
  it('percent returns null on zero base', () => {
    expect(percent(5, 0)).toBeNull();
    expect(percent(25, 200)!.toString()).toBe('12.5');
  });
  it('uses banker rounding', () => {
    expect(toMoneyString('2.345')).toBe('2.34');
    expect(toMoneyString('2.355')).toBe('2.36');
  });
});
