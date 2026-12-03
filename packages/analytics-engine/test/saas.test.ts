import { describe, expect, it } from 'vitest';
import { averageChurnPct, ltv, saasSeries, snapshot, type SubscriptionSpan } from '../src/saas';

const span = (customerId: string, paidFrom: string | null, endsOn: string | null, mrrUsd: number | null = 100): SubscriptionSpan =>
  ({ customerId, productId: 'p', mrrUsd, paidFrom, endsOn });

describe('saas metrics', () => {
  it('snapshot counts paying subscriptions only', () => {
    const s = snapshot([span('a', '2026-01-10', null), span('b', '2026-02-01', null), span('c', '2026-01-01', '2026-01-15'), span('d', null, null)], '2026-01-31');
    expect(s.mrr).toBe(100);
    expect([...s.customers.keys()]).toEqual(['a']);
  });

  it('end date is exclusive; unpriced subscriptions are counted separately', () => {
    expect(snapshot([span('a', '2026-01-01', '2026-01-31')], '2026-01-31').mrr).toBe(0);
    const s = snapshot([span('a', '2026-01-01', null, null)], '2026-01-31');
    expect(s.unpriced).toBe(1);
    expect(s.customers.size).toBe(1);
  });

  it('monthly series: new, churned, reactivated, churn %', () => {
    const spans = [
      span('a', '2026-01-05', null),
      span('b', '2026-01-20', '2026-02-10'),
      span('c', '2026-02-03', null, 50),
      span('b', '2026-03-15', null),
    ];
    const [jan, feb, mar] = saasSeries(spans, ['2026-01-01', '2026-02-01', '2026-03-01'], '2026-03-20');
    expect(jan).toMatchObject({ mrr: 200, activeCustomers: 2, newCustomers: 2, churnedCustomers: 0, startCustomers: 0, customerChurnPct: null });
    expect(feb).toMatchObject({ mrr: 150, newCustomers: 1, churnedCustomers: 1, startCustomers: 2, customerChurnPct: 50, revenueChurnPct: 50, newMrr: 50, churnedMrr: 100, arpu: 75 });
    expect(mar).toMatchObject({ partial: true, mrr: 250, reactivatedCustomers: 1, newCustomers: 0, churnedCustomers: 0 });
  });

  it('LTV needs observed churn', () => {
    const months = saasSeries([span('a', '2026-01-01', '2026-02-15'), span('b', '2026-01-01', null)], ['2026-01-01', '2026-02-01', '2026-03-01'], '2026-03-10');
    const churn = averageChurnPct(months);
    expect(churn).toEqual({ value: 50, basedOn: 1 }); // Feb: 1 of 2 churned (Mar is partial)
    expect(ltv(100, churn.value)).toBe(200);
    expect(ltv(100, 0)).toBeNull();
    expect(ltv(null, 5)).toBeNull();
  });
});
