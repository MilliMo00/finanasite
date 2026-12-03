import type { IntegrationAdapter } from '../types';

/**
 * METRA AI — the platform's read-only export (METRA backend/routers/finance_hub.py), pulled every
 * 30 minutes into metra_* tables (see ./sync.ts). The money itself comes from TriBit: METRA's
 * top-ups are TriBit (Crypto Cloud) invoices, so they are context here, never a second income row.
 */
export const metraAiAdapter: IntegrationAdapter = {
  provider: 'metra_ai',
  displayName: 'METRA AI',
  description: 'Import METRA top-ups with their customer, balance spending by category and AI usage by model.',
  capabilities: [
    'Top-ups with the METRA customer and TriBit invoice',
    'Balance spending per day and category',
    'Post generation AI usage by model',
    'CRM funnel AI usage by model',
    'Check every 30 minutes',
  ],
  implemented: true,
};
