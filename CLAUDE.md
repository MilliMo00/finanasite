# METRA Business Hub — notes for Claude
- Monorepo (npm workspaces). See README.md and docs/ARCHITECTURE.md.
- Schema changes: edit `apps/api/src/db/schema/*`, then `npm run db:generate` and `npm run db:migrate`. Never edit an applied migration.
- Money: never use JS floats for amounts; use `@metra/finance-engine` (decimal.js). Amounts travel as strings.
- Every create/update/delete must call `writeAudit` inside the same transaction.
- Every mutating API call needs header `x-requested-with: metra` (CSRF guard).
- Never invent METRA AI or TriBit endpoints/fields; adapters stay unimplemented until official docs exist.
- Tests: `npm test` (API tests reset `metra_hub_test`).
