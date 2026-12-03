import { describe, expect, it } from 'vitest';
import { allocateProfit } from '../src/distribution';

describe('allocateProfit', () => {
  it('retains, then splits by share', () => {
    const r = allocateProfit('10000', '20', [{ partnerId: 'a', sharePercent: 60 }, { partnerId: 'b', sharePercent: 40 }]);
    expect(r).toMatchObject({ distributable: '8000.00', retained: '2000.00', unallocated: '0.00', nothingToDistribute: false });
    expect(r.allocations.map((a) => a.amount)).toEqual(['4800.00', '3200.00']);
  });

  it('never loses or creates a cent', () => {
    const r = allocateProfit('100.01', '0', [{ partnerId: 'a', sharePercent: 50 }, { partnerId: 'b', sharePercent: 50 }]);
    expect(r.allocations.map((a) => a.amount)).toEqual(['50.01', '50.00']);
    expect(r.unallocated).toBe('0.00');
    const thirds = allocateProfit('100', '0', [1, 2, 3].map((i) => ({ partnerId: String(i), sharePercent: '33.3333' })));
    // 99.9999% assigned: one cent stays in the company instead of being invented
    expect(thirds.allocations.map((a) => a.amount)).toEqual(['33.33', '33.33', '33.33']);
    expect(thirds).toMatchObject({ unallocated: '0.01', retained: '0.01' });
  });

  it('shares under 100% leave the rest in the company', () => {
    const r = allocateProfit('1000', '10', [{ partnerId: 'a', sharePercent: 50 }]);
    expect(r).toMatchObject({ distributable: '900.00', unallocated: '450.00', retained: '550.00' });
    expect(r.allocations[0]!.amount).toBe('450.00');
  });

  it('a loss is never distributed', () => {
    const r = allocateProfit('-500', '0', [{ partnerId: 'a', sharePercent: 100 }]);
    expect(r).toMatchObject({ distributable: '0.00', nothingToDistribute: true, netProfit: '-500.00' });
    expect(r.allocations[0]!.amount).toBe('0.00');
  });

  it('rejects invalid input', () => {
    expect(() => allocateProfit('1', '0', [{ partnerId: 'a', sharePercent: 70 }, { partnerId: 'b', sharePercent: 40 }])).toThrow();
    expect(() => allocateProfit('1', '120', [])).toThrow();
  });
});
