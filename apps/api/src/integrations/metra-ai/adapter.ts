import type { IntegrationAdapter } from '../types';

/**
 * METRA AI connector — NOT IMPLEMENTED.
 * Waiting for METRA AI API documentation and credentials. Do not add endpoints or field
 * mappings until they are confirmed by that documentation.
 */
export const metraAiAdapter: IntegrationAdapter = {
  provider: 'metra_ai',
  displayName: 'METRA AI',
  description: 'Synchronise customers, products, subscriptions and payments from the METRA AI platform.',
  capabilities: [
    'Customer synchronization',
    'Product synchronization',
    'Subscription synchronization',
    'Payment synchronization',
    'Customer status synchronization',
  ],
  implemented: false,
};
