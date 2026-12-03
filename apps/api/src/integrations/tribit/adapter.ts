import type { IntegrationAdapter } from '../types';

/**
 * TriBit crypto payment connector — NOT IMPLEMENTED.
 * Will be built strictly from TriBit's official API & webhook documentation once provided.
 * No endpoints or payload fields are assumed here.
 */
export const tribitAdapter: IntegrationAdapter = {
  provider: 'tribit',
  displayName: 'TriBit',
  description: 'Import cryptocurrency payments, confirmations, refunds and provider fees from TriBit.',
  capabilities: [
    'Crypto payment synchronization',
    'Transaction status',
    'Payment confirmation',
    'Refund information (if supported)',
    'Transaction references',
    'Provider fees (if available)',
  ],
  implemented: false,
};
