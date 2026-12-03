import { describe, expect, it } from 'vitest';
import { projectForecast, scenarioDefaults, summarize, type ForecastAssumptions } from '../src/forecast';

const base: ForecastAssumptions = {
  revenueModel: 'customers', startingCustomers: 100, newCustomersPerMonth: 10, churnRatePct: 5, arpu: 50,
  baseMonthlyRevenue: 0, revenueGrowthPct: 0, feeRatePct: 2, marketingMonthly: 500, salariesMonthly: 2000,
  otherCostsMonthly: 300, costGrowthPct: 0, includeRecurring: true, includePlanned: true,
};

describe('forecast', () => {
  it('projects customers, revenue, costs and cash month by month', () => {
    const m = projectForecast({
      assumptions: base, startMonth: '2026-01-01', months: 2, startingCash: 1000,
      recurringByMonth: { '2026-01-01': 100 }, plannedByMonth: { '2026-02-01': 400 },
    });
    // t1: 100×0.95+10 = 105 customers → 5250 revenue, fees 105, costs 105+500+2000+300+100 = 3005
    expect(m[0]).toMatchObject({ month: '2026-01-01', customers: 105, revenue: 5250, fees: 105, costs: 3005, profit: 2245, cash: 3245 });
    // t2: 105×0.95+10 = 109.75 → 5487.5 revenue, fees 109.75, planned 400
    expect(m[1]).toMatchObject({ month: '2026-02-01', revenue: 5487.5, planned: 400, recurring: 0 });
    expect(m[1]!.cash).toBeCloseTo(3245 + 5487.5 - (109.75 + 500 + 2000 + 300 + 400), 2);
  });

  it('supports the growth model and excluded schedules', () => {
    const m = projectForecast({
      assumptions: { ...base, revenueModel: 'growth', baseMonthlyRevenue: 1000, revenueGrowthPct: 10, includeRecurring: false },
      startMonth: '2026-01-01', months: 2, startingCash: 0, recurringByMonth: { '2026-01-01': 999 }, plannedByMonth: {},
    });
    expect(m[0]!.revenue).toBe(1100);
    expect(m[1]!.revenue).toBe(1210);
    expect(m[0]!.recurring).toBe(0);
  });

  it('scenarios move in the expected direction', () => {
    const b = { ...base, revenueGrowthPct: 4 };
    const c = scenarioDefaults(b, 'conservative');
    const a = scenarioDefaults(b, 'aggressive');
    expect(c.newCustomersPerMonth).toBeLessThan(b.newCustomersPerMonth);
    expect(c.churnRatePct).toBeGreaterThan(b.churnRatePct);
    expect(a.revenueGrowthPct).toBeGreaterThan(b.revenueGrowthPct);
  });

  it('summarizes runway', () => {
    const m = projectForecast({ assumptions: { ...base, arpu: 0 }, startMonth: '2026-01-01', months: 3, startingCash: 5000, recurringByMonth: {}, plannedByMonth: {} });
    const s = summarize(m);
    expect(s.cashRunsOutIn).toBe('2026-02-01');
    expect(s.lowestCashMonth).toBe('2026-03-01');
  });
});
