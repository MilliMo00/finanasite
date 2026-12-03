import { and, eq, isNull } from 'drizzle-orm';
import { monthlyEquivalent, Decimal, todayISO } from '@metra/finance-engine';
import { isPayingOn, type SubscriptionSpan } from '@metra/analytics-engine';
import type { BillingInterval, CustomerStatus } from '@metra/shared';
import type { DbOrTx } from '../../db/client';
import { customers, subscriptions } from '../../db/schema';
import { updateAudited } from '../../lib/audited';
import type { AuditContext } from '../../lib/audit';

type Sub = typeof subscriptions.$inferSelect;
export const ENDED_STATUSES = ['cancelled', 'expired', 'paused'] as const;

/**
 * When a subscription counts toward MRR (see analytics-engine/saas.ts):
 *  - trials never count; otherwise from the start date, or from the trial end if later;
 *  - until `endedOn` (exclusive). Cancelled/expired/paused rows without an end date stop at the
 *    cancellation date, else at their last update (the best date we have).
 */
export function spanDates(s: Sub): { paidFrom: string | null; endsOn: string | null } {
  const paidFrom = s.status === 'trialing' ? null : s.trialEndsOn && s.trialEndsOn > s.startedOn ? s.trialEndsOn : s.startedOn;
  const endsOn = s.endedOn ?? ((ENDED_STATUSES as readonly string[]).includes(s.status) ? s.cancelledOn ?? s.updatedAt.toISOString().slice(0, 10) : null);
  return { paidFrom, endsOn };
}

export function monthlyAmount(s: Sub): Decimal {
  return monthlyEquivalent(s.amount, { interval: s.billingInterval as BillingInterval, customDays: s.customIntervalDays ?? undefined });
}

export function toSpan(s: Sub, rates: Map<string, string>): SubscriptionSpan & { id: string } {
  const rate = rates.get(s.currency);
  return {
    id: s.id, customerId: s.customerId, productId: s.productId,
    mrrUsd: rate ? Number(monthlyAmount(s).times(rate).toFixed(2)) : null,
    ...spanDates(s),
  };
}

export async function loadSubscriptions(db: DbOrTx, org: string): Promise<Sub[]> {
  return db.select().from(subscriptions).where(and(eq(subscriptions.organizationId, org), isNull(subscriptions.deletedAt)));
}

/** Customer status derived from subscriptions; null when the customer has none (status is then manual). */
export function deriveStatus(subs: Sub[], today = todayISO()): { status: CustomerStatus; convertedOn: string | null; churnedOn: string | null } | null {
  if (!subs.length) return null;
  const dated = subs.map((s) => ({ s, ...spanDates(s) }));
  const paidStarts = dated.map((d) => d.paidFrom).filter((d): d is string => !!d && d <= today).sort();
  const convertedOn = paidStarts[0] ?? null;
  const paying = dated.filter((d) => isPayingOn({ customerId: '', productId: null, mrrUsd: 0, paidFrom: d.paidFrom, endsOn: d.endsOn }, today));
  if (paying.length) return { status: paying.every((d) => d.s.status === 'past_due') ? 'past_due' : 'active', convertedOn, churnedOn: null };
  const upcoming = dated.some((d) => d.s.status === 'trialing' || (d.paidFrom !== null && d.paidFrom > today && (!d.endsOn || d.endsOn > today)));
  if (upcoming) return { status: 'trial', convertedOn, churnedOn: null };
  if (convertedOn) {
    const ends = dated.map((d) => d.endsOn).filter((d): d is string => !!d).sort();
    return { status: 'churned', convertedOn, churnedOn: ends.at(-1) ?? null };
  }
  return { status: 'cancelled', convertedOn: null, churnedOn: null };
}

/** Keep the stored customer status in step with their subscriptions (same transaction, audited). */
export async function syncCustomerStatus(tx: DbOrTx, org: string, customerId: string, ctx: AuditContext) {
  const [c] = await tx.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.organizationId, org)));
  if (!c) return;
  const subs = await tx.select().from(subscriptions).where(and(eq(subscriptions.customerId, customerId), isNull(subscriptions.deletedAt)));
  const d = deriveStatus(subs);
  if (!d) return;
  if (d.status !== c.status || d.convertedOn !== c.convertedOn || d.churnedOn !== c.churnedOn) {
    await updateAudited(tx, customers, c, d, ctx, 'customer');
  }
}
