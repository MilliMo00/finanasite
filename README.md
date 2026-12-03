# METRA Business Hub

Independent internal finance & business-intelligence platform for METRA AI.
Works from day one with manual entry and CSV import; external integrations (METRA AI, TriBit) plug in later as separate connectors.

## Requirements
- Node.js ≥ 22 (developed on 26)
- PostgreSQL ≥ 15 (developed on 17)

## First run
```bash
npm install
createdb metra_hub                       # and metra_hub_test for the test suite
cp apps/api/.env.example apps/api/.env   # adjust DATABASE_URL if needed
npm run db:migrate
npm run dev                              # API on :4000, web on http://localhost:5173
```
Open http://localhost:5173 — the first visit shows **Set up Business Hub**, which creates the organization and the owner account (allowed only once).

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` | API (watch mode) + web dev server |
| `npm test` | Unit tests (finance engine) + API integration tests (resets `metra_hub_test`) |
| `npm run typecheck` | TypeScript across all workspaces |
| `npm run build` | Production build of the web app |
| `npm run db:generate` | Generate a migration after editing `apps/api/src/db/schema` |
| `npm run db:migrate` | Apply migrations |

## Layout
```
apps/api                  Fastify REST API, Drizzle ORM, migrations (apps/api/drizzle)
apps/web                  React + Vite + Tailwind UI
packages/shared           Enums, constants, zod schemas shared by API and UI
packages/finance-engine   Pure money / FX / recurring-schedule calculations
packages/analytics-engine SaaS metrics and forecasting (Phases 3–4)
docs/ARCHITECTURE.md      Architecture, data model, accounting rules, phase plan
```
