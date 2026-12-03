import type { IntegrationProvider } from '@metra/shared';

/**
 * Contract every external connector implements. Connectors only translate external data into
 * the app's own records (with source + external_id) — the rest of the app never depends on them.
 *
 * A connector is `implemented: false` until its official API documentation and credentials are
 * available. Unimplemented connectors cannot be connected or synced; nothing is simulated.
 */
export interface IntegrationAdapter {
  provider: IntegrationProvider;
  displayName: string;
  description: string;
  /** What this connector will synchronise once implemented. */
  capabilities: string[];
  implemented: boolean;
  /** Validate credentials against the provider. */
  testConnection?(credentials: Record<string, string>): Promise<{ ok: boolean; message?: string }>;
  /** Pull changes since the last sync and upsert them via the import pipeline. */
  sync?(ctx: SyncContext): Promise<SyncResult>;
}

export interface SyncContext {
  organizationId: string;
  credentials: Record<string, string>;
  since: Date | null;
}

export interface SyncResult {
  created: number;
  updated: number;
  skipped: number;
  errors: Array<{ externalId?: string; message: string }>;
}
