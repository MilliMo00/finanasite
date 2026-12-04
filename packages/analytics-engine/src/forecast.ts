/**
 * Monthly financial forecast. Pure and deterministic: every input is explicit, so the
 * projection can always be explained line by line.
 *
 *   customers(t) = customers(t−1) × (1 − churn) + newCustomers
 *   revenue(t)   = 'customers' model: customers(t) × ARPU
 *                  'growth' model:    baseRevenue × (1 + revenueGrowth)^t
 *   costs(t)     = fees (revenue × feeRate) + AI (revenue × aiCost%) + marketing + salaries
 *                  + otherCosts × (1 + costGrowth)^t + recurring(t) + planned(t)
 *   bonuses(t)   = Σ profit shares: pct × (revenue − costs) when revenue(t) ≥ the share's threshold
 *   profit(t)    = revenue(t) − costs(t) − bonuses(t)
 *   cash(t)      = cash(t−1) + profit(t)      (no distributions, no financing)
 *
 * Recurring and planned amounts come from the actual schedules, so they are excluded
 * from `otherCosts` by the caller to avoid double counting.
 */
export interface ForecastAssumptions {
  revenueModel: 'customers' | 'growth';
  /** Active paying customers at the start. */
  startingCustomers: number;
  newCustomersPerMonth: number;
  /** Monthly churn, percent (0–100). */
  churnRatePct: number;
  /** Average revenue per customer per month, USD. */
  arpu: number;
  /** Revenue per month at the start ('growth' model), USD. */
  baseMonthlyRevenue: number;
  /** Monthly revenue growth, percent ('growth' model). */
  revenueGrowthPct: number;
  /** Payment/provider fees as percent of revenue. */
  feeRatePct: number;
  /** AI provider cost as percent of revenue (it grows with usage). */
  aiCostPct: number;
  marketingMonthly: number;
  salariesMonthly: number;
  /** Other variable costs per month (excluding recurring & planned), USD. */
  otherCostsMonthly: number;
  /** Monthly growth of other costs, percent. */
  costGrowthPct: number;
  includeRecurring: boolean;
  includePlanned: boolean;
}

export interface ForecastMonth {
  month: string; // YYYY-MM-01
  customers: number;
  revenue: number;
  fees: number;
  marketing: number;
  salaries: number;
  otherCosts: number;
  aiCost: number;
  /** Profit-share bonuses (e.g. technician's % of net profit above a revenue threshold). */
  bonuses: number;
  recurring: number;
  planned: number;
  costs: number;
  profit: number;
  cash: number;
}

export interface ForecastInput {
  assumptions: ForecastAssumptions;
  /** First projected month (YYYY-MM-01). */
  startMonth: string;
  months: number;
  startingCash: number;
  /** Scheduled costs by month key (YYYY-MM-01), USD. */
  recurringByMonth: Record<string, number>;
  plannedByMonth: Record<string, number>;
  /** Team members paid a percent of net profit once monthly revenue reaches a threshold. */
  profitShares?: Array<{ name: string; pct: number; minRevenue: number | null }>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function addMonthsKey(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}

export function projectForecast(input: ForecastInput): ForecastMonth[] {
  const a = input.assumptions;
  const out: ForecastMonth[] = [];
  let customers = Math.max(0, a.startingCustomers);
  let cash = input.startingCash;
  const churn = Math.min(Math.max(a.churnRatePct, 0), 100) / 100;
  for (let t = 1; t <= input.months; t++) {
    const month = addMonthsKey(input.startMonth, t - 1);
    customers = customers * (1 - churn) + Math.max(0, a.newCustomersPerMonth);
    const revenue = a.revenueModel === 'customers'
      ? customers * a.arpu
      : a.baseMonthlyRevenue * Math.pow(1 + a.revenueGrowthPct / 100, t);
    const fees = revenue * (a.feeRatePct / 100);
    const otherCosts = a.otherCostsMonthly * Math.pow(1 + a.costGrowthPct / 100, t);
    const recurring = a.includeRecurring ? input.recurringByMonth[month] ?? 0 : 0;
    const planned = a.includePlanned ? input.plannedByMonth[month] ?? 0 : 0;
    const aiCost = revenue * ((a.aiCostPct ?? 0) / 100);
    const costs0 = fees + aiCost + a.marketingMonthly + a.salariesMonthly + otherCosts + recurring + planned;
    const before = revenue - costs0;
    const bonuses = (input.profitShares ?? []).reduce((s, p) =>
      s + (before > 0 && (p.minRevenue === null || revenue >= p.minRevenue) ? before * (p.pct / 100) : 0), 0);
    const costs = costs0 + bonuses;
    const profit = revenue - costs;
    cash += profit;
    out.push({
      month, customers: Math.round(customers * 10) / 10, revenue: r2(revenue), fees: r2(fees), marketing: r2(a.marketingMonthly),
      salaries: r2(a.salariesMonthly), otherCosts: r2(otherCosts), aiCost: r2(aiCost), bonuses: r2(bonuses), recurring: r2(recurring), planned: r2(planned),
      costs: r2(costs), profit: r2(profit), cash: r2(cash),
    });
  }
  return out;
}

/** Scenario multipliers applied to the data-derived baseline (before user overrides). */
export function scenarioDefaults(base: ForecastAssumptions, scenario: 'conservative' | 'base' | 'aggressive'): ForecastAssumptions {
  if (scenario === 'base') return { ...base };
  const c = scenario === 'conservative';
  const growth = (g: number) => (c ? (g > 0 ? g * 0.5 : g * 1.5) : g > 0 ? g * 1.5 : g * 0.5);
  return {
    ...base,
    newCustomersPerMonth: r2(base.newCustomersPerMonth * (c ? 0.5 : 1.5)),
    churnRatePct: r2(base.churnRatePct * (c ? 1.5 : 0.7)),
    revenueGrowthPct: r2(growth(base.revenueGrowthPct)),
    costGrowthPct: r2(c ? base.costGrowthPct + 1 : base.costGrowthPct),
  };
}

export function summarize(months: ForecastMonth[]) {
  const sum = (k: keyof ForecastMonth) => r2(months.reduce((s, m) => s + (m[k] as number), 0));
  const lowest = months.reduce((lo, m) => (m.cash < lo.cash ? m : lo), months[0] ?? { cash: 0, month: '' } as ForecastMonth);
  const firstNegative = months.find((m) => m.cash < 0)?.month ?? null;
  return {
    revenue: sum('revenue'), costs: sum('costs'), profit: sum('profit'),
    endingCash: months.at(-1)?.cash ?? 0, endingCustomers: months.at(-1)?.customers ?? 0,
    lowestCash: lowest?.cash ?? 0, lowestCashMonth: lowest?.month ?? null, cashRunsOutIn: firstNegative,
  };
}
