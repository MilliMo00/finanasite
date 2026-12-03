import type { IntegrationAdapter } from '../types';

/**
 * TriBit crypto payments — built from the official docs (docs.trybit.com, API v2).
 * Sync: invoice/merchant/list every 10 minutes. Instant updates: POSTBACK, verified with the
 * project SECRET KEY, then the invoice is re-read from the API. See ./sync.ts.
 */
export const tribitAdapter: IntegrationAdapter = {
  provider: 'tribit',
  displayName: 'TriBit',
  description: 'Import cryptocurrency payments, confirmations, refunds and provider fees from TriBit.',
  capabilities: [
    'Paid invoices become crypto payments and income',
    'Original amount, network, rate and USD value',
    'TriBit service and network fees',
    'Transaction hashes and order IDs',
    'Instant updates via POSTBACK, check every 10 minutes',
  ],
  implemented: true,
};
