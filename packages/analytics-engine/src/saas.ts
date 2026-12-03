/**
 * SaaS metrics from subscription date ranges. Pure functions: no DB, no I/O.
 *
 * A subscription contributes MRR on day `d` when `paidFrom <= d < endsOn`:
 *  - `paidFrom` = start date, or the trial end if later; trials (status trialing) never count;
 *  - `endsOn`   = the date it stopped (cancelled / expired / paused), or null while running.
 * Month-end snapshots are taken on the last day of each month (or `asOf` for the current one).
 */

export interface SubscriptionSpan {
  customerId: string;
  productId: string | null;
  /** Monthly-normalised amount in USD; null when its currency has no exchange rate. */
  mrrUsd: number | null;
  paidFrom: string | null;
  endsOn: string | null;
}

export interface SaasMonth {
  month: string; // YYYY-MM-01
  /** True for the current, unfinished month (snapshot taken at `asOf`). */
  partial: boolean;
  mrr: number;
  activeCustomers: number;
  newCustomers: number;
  reactivatedCustomers: number;
  churnedCustomers: number;
  /** Customers active at the start of the month (= end of previous month). */
  startCustomers: number;
  /** MRR at the start of the month (= end of previous month). */
  startMrr: number;
  newMrr: number;
  churnedMrr: number;
  /** churned ÷ customers at start, %; null when there were none at the start. */
  customerChurnPct: number | null;
  /** churned MRR ÷ MRR at start, %; null when MRR at start was 0. */
  revenueChurnPct: number | null;
  /** MRR ÷ active customers; null with no customers. */
  arpu: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export const isPayingOn = (s: SubscriptionSpan, day: string) =>
  s.paidFrom !== null && s.paidFrom <= day && (s.endsOn === null || s.endsOn > day);

/** MRR and paying customers on one day. */
export function snapshot(spans: SubscriptionSpan[], day: string) {
  const customers = new Map<string, number>();
  let mrr = 0;
  let unpriced = 0;
  for (const s of spans) {
    if (!isPayingOn(s, day)) continue;
    if (s.mrrUsd === null) unpriced++;
    else mrr += s.mrrUsd;
    customers.set(s.customerId, (customers.get(s.customerId) ?? 0) + (s.mrrUsd ?? 0));
  }
  return { mrr: r2(mrr), customers, unpriced };
}

const lastDayOfMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m!, 0));
  return d.toISOString().slice(0, 10);
};
const prevDay = (iso: string) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Monthly series for `months` (YYYY-MM-01 keys, ascending). The month containing `asOf` is partial. */
export function saasSeries(spans: SubscriptionSpan[], months: string[], asOf: string): SaasMonth[] {
  const everPaidBefore = (customerId: string, day: string) => spans.some((s) => s.customerId === customerId && s.paidFrom !== null && s.paidFrom <= day);
  return months.map((month) => {
    const partial = asOf.slice(0, 7) === month.slice(0, 7);
    const end = partial ? asOf : lastDayOfMonth(month);
    const startDay = prevDay(month);
    const start = snapshot(spans, startDay);
    const now = snapshot(spans, end);
    let newCustomers = 0, reactivated = 0, churned = 0, newMrr = 0, churnedMrr = 0;
    for (const [c, v] of now.customers) {
      if (start.customers.has(c)) continue;
      if (everPaidBefore(c, startDay)) reactivated++;
      else newCustomers++;
      newMrr += v;
    }
    for (const [c, v] of start.customers) {
      if (!now.customers.has(c)) { churned++; churnedMrr += v; }
    }
    const startCustomers = start.customers.size;
    const active = now.customers.size;
    return {
      month, partial, mrr: now.mrr, activeCustomers: active, newCustomers, reactivatedCustomers: reactivated, churnedCustomers: churned, startCustomers, startMrr: start.mrr,
      newMrr: r2(newMrr), churnedMrr: r2(churnedMrr),
      customerChurnPct: startCustomers ? r2((churned / startCustomers) * 100) : null,
      revenueChurnPct: start.mrr > 0 ? r2((churnedMrr / start.mrr) * 100) : null,
      arpu: active ? r2(now.mrr / active) : null,
    };
  });
}

/** Average monthly customer churn over complete months that had customers at the start. */
export function averageChurnPct(months: SaasMonth[]): { value: number | null; basedOn: number } {
  const usable = months.filter((m) => !m.partial && m.startCustomers > 0);
  if (!usable.length) return { value: null, basedOn: 0 };
  const churned = usable.reduce((s, m) => s + m.churnedCustomers, 0);
  const start = usable.reduce((s, m) => s + m.startCustomers, 0);
  return { value: r2((churned / start) * 100), basedOn: usable.length };
}

/** Predicted lifetime value = ARPU ÷ monthly churn. Null when churn is unknown or zero (can't be estimated). */
export function ltv(arpu: number | null, churnPct: number | null): number | null {
  if (arpu === null || churnPct === null || churnPct <= 0) return null;
  return r2(arpu / (churnPct / 100));
}
