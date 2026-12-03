import Decimal from 'decimal.js';

export interface ShareInput { partnerId: string; sharePercent: Decimal.Value }
export interface AllocationResult { partnerId: string; sharePercent: string; amount: string }
export interface DistributionCalc {
  netProfit: string;
  retainedPercent: string;
  /** Kept in the company: retained % of profit (plus any share not assigned to a partner). */
  retained: string;
  /** Retained by the retention percentage alone (profit − distributable). */
  retainedByPercent: string;
  /** Profit available to partners after retention. */
  distributable: string;
  /** Sum actually allocated to partners (what will be paid out). */
  allocated: string;
  allocations: AllocationResult[];
  /** Part of the distributable amount not covered by partner shares (shares < 100%); stays in the company. */
  unallocated: string;
  /** True when there is no profit to distribute (net profit ≤ 0). */
  nothingToDistribute: boolean;
}

/**
 * Split a period's net profit between partners. Pure and deterministic:
 *  distributable = max(net profit, 0) × (1 − retained %)
 *  partner amount = distributable × share %   (rounded to cents with the largest-remainder method,
 *  so the allocations add up exactly — no cent is lost or created).
 * A loss is never distributed. Nothing here moves money.
 */
export function allocateProfit(netProfit: Decimal.Value, retainedPercent: Decimal.Value, shares: ShareInput[]): DistributionCalc {
  const profit = new Decimal(netProfit);
  const retainedPct = new Decimal(retainedPercent);
  if (retainedPct.lt(0) || retainedPct.gt(100)) throw new Error('retainedPercent must be between 0 and 100');
  const totalShare = shares.reduce((s, x) => s.plus(x.sharePercent), new Decimal(0));
  if (totalShare.gt(100)) throw new Error('Partner shares add up to more than 100%');

  const base = Decimal.max(profit, 0);
  const distributable = base.times(new Decimal(100).minus(retainedPct)).div(100).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const toAllocateCents = distributable.times(totalShare).div(100).times(100).toDecimalPlaces(0, Decimal.ROUND_DOWN);

  const raw = shares.map((s, i) => {
    const exactCents = distributable.times(s.sharePercent).div(100).times(100);
    const floor = exactCents.toDecimalPlaces(0, Decimal.ROUND_DOWN);
    return { i, s, floor, rem: exactCents.minus(floor) };
  });
  let left = toAllocateCents.minus(raw.reduce((t, r) => t.plus(r.floor), new Decimal(0)));
  for (const r of [...raw].sort((a, b) => b.rem.comparedTo(a.rem) || a.i - b.i)) {
    if (left.lte(0)) break;
    r.floor = r.floor.plus(1);
    left = left.minus(1);
  }
  const allocations = raw.map((r) => ({ partnerId: r.s.partnerId, sharePercent: new Decimal(r.s.sharePercent).toFixed(), amount: r.floor.div(100).toFixed(2) }));
  const allocated = allocations.reduce((t, a) => t.plus(a.amount), new Decimal(0));
  const unallocated = distributable.minus(allocated);
  return {
    netProfit: profit.toFixed(2),
    retainedPercent: retainedPct.toFixed(),
    retained: base.minus(allocated).toFixed(2),
    retainedByPercent: base.minus(distributable).toFixed(2),
    distributable: distributable.toFixed(2),
    allocated: allocated.toFixed(2),
    allocations,
    unallocated: unallocated.toFixed(2),
    nothingToDistribute: base.lte(0),
  };
}
