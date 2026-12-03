import type { IntegrationProvider } from '@metra/shared';
import type { IntegrationAdapter } from './types';
import { metraAiAdapter } from './metra-ai/adapter';
import { tribitAdapter } from './tribit/adapter';

export const integrationRegistry: Record<IntegrationProvider, IntegrationAdapter> = {
  metra_ai: metraAiAdapter,
  tribit: tribitAdapter,
};
