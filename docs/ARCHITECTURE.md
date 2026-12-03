# METRA Business Hub — Architecture

## 1. Principles
- **Standalone.** Every module works with manual entry and CSV import. No external service is required to run.
- **Integrations are adapters.** METRA AI and TriBit connectors live in `apps/api/src/integrations/<provider>`. They translate external data into the app's own records (with `source` + `external_id`). They stay `implemented: false` until official API docs and credentials exist — nothing is simulated or guessed.
- **Calculations live in engines, not in routes.** `finance-engine` (money, FX, schedules, P&L) and `analytics-engine` (SaaS metrics, forecasts) are pure TypeScript packages with unit tests, reused by the API (and the UI where useful).
- **No fabricated data.** New organizations get editable reference data only (categories, departments, initial products, assets). Metrics without enough data return `insufficient_data`.

## 2. Stack
| Layer | Choice | Why |
|---|---|---|
| Database | PostgreSQL 17 | Relational integrity, `numeric` for exact money, partial unique indexes, triggers |
| ORM / migrations | Drizzle ORM + drizzle-kit | Typed SQL, plain SQL migrations under version control |
| API | Fastify 5 + zod | Fast, schema-validated, plugin architecture |
| Money | `numeric(38,18)` + decimal.js | No floating-point errors; holds 18-decimal crypto amounts |
| Auth | Own session auth: scrypt hashes, random 256-bit tokens stored as SHA-256, httpOnly SameSite cookie, CSRF header + Origin check, login rate limit | No third-party dependency, server-side revocation |
| UI | React 19, Vite, Tailwind 4, TanStack Query, Radix primitives, lucide icons | Accessible primitives, cached server state |
| Tests | Vitest (engine unit tests, API integration tests on a dedicated `_test` DB) | |

## 3. Data model
All business tables carry `organization_id` (multi-tenant ready), `created_at/updated_at`, and financial/business records carry `deleted_at` (soft delete — history is never lost).

**Provenance (spec §2).** Financial records have `source` (`manual | csv_import | metra_ai_api | tribit_api | other`), `external_id` and `import_batch_id`. A partial unique index on `(organization_id, source, external_id)` makes duplicate imports impossible at the database level; `imported_records` additionally registers every imported external record per entity type.

**Multi-currency.** Every money row stores the original `amount` + `currency`, the `fx_rate` at transaction time and the reporting-currency value (`amount_usd`). Historical rates live in `exchange_rates`. Assets (USD, EUR, USDT, USDC, BTC, ETH, …) are configurable per organization.

| Area | Tables |
|---|---|
| Core | organizations, users, memberships (role), sessions |
| Reference | assets, exchange_rates, categories (income/expense, 2 levels), departments, vendors, financial_accounts, attachments |
| CRM | customers, products, subscriptions |
| Finance | payments (income + refunds), expenses, transfers, crypto_transactions |
| Planning | recurring_expenses, recurring_expense_occurrences, planned_expenses, budgets, forecast_assumptions |
| Growth | campaigns, content_projects |
| Team & partners | employees, partners, partner_contributions, distributions, distribution_allocations |
| System | audit_logs, integrations, integration_sync_runs, import_batches, imported_records |

## 4. Accounting rules and how they are enforced
| Rule | Enforcement |
|---|---|
| Revenue and expenses are separate | Separate tables `payments` / `expenses` |
| Refunds handled correctly | Refund = separate `payments` row, `kind='refund'`, must reference the original (`CHECK`); original history is never rewritten |
| Only real income counts | Only `status='completed'` payments are recognised revenue |
| Internal transfers are not income/expense | Separate `transfers` table, excluded from P&L |
| Planned expenses don't affect profit | `planned_expenses` is separate; when paid it links to a real `expenses` row |
| Recurring ≠ paid | `recurring_expense_occurrences` are expectations (`expected`) until linked to an actual expense |
| Distributions aren't operating expenses | `distributions` / `distribution_allocations`, never in `expenses`; never executed automatically; calculation snapshot stored |
| Crypto keeps original amount and valuation | `crypto_transactions`: amount in asset, rate, gross USD value, network fee, provider fee, **net amount available** |
| No duplicate imports | Partial unique index + `imported_records` unique key |
| Every modification auditable | `audit_logs` written in the same DB transaction as the change; table is append-only (DB trigger blocks UPDATE/DELETE); secrets redacted |
| Positive amounts, valid rates | `CHECK` constraints |

## 5. Metric definitions (single source: `apps/api/src/modules/finance/ledger.ts`)
| Metric | Definition |
|---|---|
| Revenue | Completed payments (incl. ones later refunded, at their original date) − completed refunds (at the refund date). Pending/failed/cancelled never count |
| Total expenses | Paid expenses − paid vendor refunds + payment-processing/provider fees |
| Net profit | Revenue − total expenses |
| Profit margin | Net profit ÷ revenue; "Insufficient data" when revenue is 0 |
| Cash balance | Σ active account balances valued at the latest USD rate; "Insufficient data" if any account currency has no rate |
| Account balance | Opening balance + movements on/after the opening date (payments net of fees, refunds, expenses, transfers, partner contributions, − paid profit distributions), in the account's currency. A transaction linked to an account must be in that account's currency |
| MRR / ARR | Σ monthly-normalised subscriptions paying today × latest rate; ARR = MRR × 12. "Paying on day d" = `paidFrom ≤ d < endsOn`, where paidFrom = start (or trial end if later; trials never count) and endsOn = `ended_on` (cancelled/expired/paused rows without it stop at the cancellation date / last update). Same function for Overview and SaaS Analytics (`analytics-engine/saas.ts`). "Insufficient data" if any paying subscription has no exchange rate |
| Customer status | Derived from subscriptions when the customer has any (active / past due / trial / churned); manual otherwise |
| Customer churn | Over the last ≤3 complete months: customers lost ÷ customers paying at the start of each month |
| Revenue churn | Same window: MRR of lost customers ÷ MRR at the start of each month |
| ARPU / LTV | ARPU = MRR ÷ paying customers. LTV = ARPU ÷ monthly customer churn; insufficient while no churn has been observed |
| CAC / payback | Marketing cost area (see below) ÷ new paying customers, last ≤3 complete months. Payback = CAC ÷ ARPU |
| Product contribution | Revenue − payment fees − paid expenses linked to the product (`expenses.product_id`). Shared costs are not allocated |
| Cost areas | Marketing, Content and Infrastructure pages show paid expenses whose department or top-level category is named after the area (Infrastructure also includes the "AI" category), or that are linked to a campaign (Marketing) / content project (Content). Defined once in `ledger.ts` (`COST_AREAS`) |
| Campaign metrics | Lifetime, per campaign: spend = linked paid expenses; acquired = customers linked to the campaign; revenue = their recognised revenue. CAC = spend ÷ acquired; ROAS = revenue ÷ spend; ROI = (revenue − spend) ÷ spend. "—" when the divisor is 0 |
| Team: monthly commitment | Active members' agreed pay normalised to a month × latest rate. People with no agreed pay or no exchange rate are excluded and flagged |
| Team payments | "Pay" creates a normal paid expense: category Team, subcategory Salaries / Bonuses / Commissions / Contractors, the person's department (or Team), `employee_id` set. It counts in profit, budgets and Expenses like any expense |
| Partner contribution | Money a partner put in. Increases the account balance; never revenue, never profit |
| Profit distribution | Never automatic. Draft → Approved → Paid (or Cancelled). Calculation for a period: net profit (same definition as Overview) − kept-in-company % = distributable; each partner gets distributable × share %, rounded down to cents with the remainder assigned by largest remainder. Shares under 100% leave an unassigned part in the company. A loss is never distributed. Periods of non-cancelled distributions may not overlap. The calculation is redone on edit/approve and stored as a snapshot (`distributions.calculation`) |
| Distribution payout | Not an expense, does not change profit. Lowers the chosen USD account's balance (optional). Cancelling a paid distribution reverses that |
| Retained earnings | All-time net profit − distributions paid out |
| Known limitation | Price changes on an existing subscription are not versioned: MRR history uses the current price |
| Upcoming expenses | Planned (planned/approved/due) + expected recurring occurrences in the next 30 days |
| Crypto | gross = amount × rate; net available = gross − provider fee − network fee × rate. A confirmed payment creates a linked income row (fees recorded as payment fees) |
| Recurring: monthly / annual fixed costs | Active templates normalised to a month (weekly × 52/12, quarterly ÷ 3, annual ÷ 12, custom × 30.4375/days) × latest rate; annual = monthly × 12 |
| Recurring: expected payments | Rows in `recurring_expense_occurrences` generated 90 days ahead (anchored on the start-date day). `expected` until confirmed; confirming creates a real expense and links it; deleting that expense returns the occurrence to `expected`. Pause/cancel/edit drops future expected rows |
| Planned expenses | Never in profit. `paid` only via "Mark paid", which creates the linked expense; deleting that expense reverts the item to `approved` |
| Budget: actual / committed | Actual = paid expenses of the month in the department (same rule as Total expenses, without fees). Committed = open planned + expected recurring due that month. Variance = actual − budget (positive = over) |
| Forecast baseline | Last ≤3 complete months. Revenue growth = mean month-over-month change; marketing / salaries = Marketing / Team department spending; other = remaining spending. Expenses tied to recurring or planned items are excluded (they are added on their own schedule). Starting cash = current cash balance. Projection starts next month; the current month is shown as actual (month to date) and never mixed with projected values |
| Forecast scenarios | Conservative: new customers ×0.5, churn ×1.5, positive growth ×0.5, cost growth +1 pt. Aggressive: new customers ×1.5, churn ×0.7, positive growth ×1.5. User overrides are stored per scenario (`forecast_assumptions`) and audited |

**CSV import.** Preview runs the full import inside a transaction and rolls it back, so the preview equals the result. Duplicates are detected by the mapped ID column or, if absent, a SHA-256 fingerprint of the mapped cells.

**Reports** (`apps/api/src/modules/reports/`). P&L by month = revenue per income category (refunds reduce the original payment's category) − payment fees − paid expenses per category; same definitions as the Overview. Cash flow = money actually in/out at each row's own rate: customer payments, partner contributions, expenses, fees, refunds, paid distributions; transfers excluded. Comparison = P&L totals of two month ranges with change and change %. Ranges are `YYYY-MM`, max 36 months.

**Alerts** are derived on every request (`alerts.ts`, thresholds in `ALERT_RULES`), never stored: negative balance, missing FX rates, cash runway (base forecast below zero within 6 months, critical within 3), overdue recurring/planned, payments pending > 7 days, budget over / projected over, last complete month loss, revenue drop > 20% vs prior 3 months, category spend spike ≥ 1.5× and ≥ $200 above average, churn ≥ 1.5× usual (and ≥ 5%), approved-unpaid distributions, active partner shares ≠ 100%. The API returns `{code, level, params, link}`; the UI renders the text.

**Exports** (`/api/exports/:dataset`): income, expenses, transfers, customers, subscriptions as UTF-8 CSV with BOM; deleted rows excluded; cells starting with `= + - @` are prefixed with `'` (formula-injection guard); every export writes an `export` audit entry with range and row count. Column names stay English.

**TriBit** (`apps/api/src/integrations/tribit/`, built from docs.trybit.com API v2). Keys (API KEY, SHOP ID, SECRET KEY) are entered on the Integrations page and stored AES-256-GCM-encrypted (`INTEGRATIONS_SECRET`). Sync: `invoice/merchant/list` in 30-day windows, every 10 minutes and on demand; first run from the chosen start date, later runs re-read the last 3 days. Instant updates: POSTBACK to `/api/webhooks/tribit/<random id>` — the JWT `token` (HS256, SECRET KEY) is required, then the invoice is re-read via `invoice/merchant/info`; the body itself is never trusted. Operation `type` (seen in live data, not in the docs): `up` = incoming payment, `dw` = withdrawal from the TriBit balance; other types are skipped. Withdrawals (`dw`, paid) → a transfer from "TriBit <asset>" to an auto-created "Wallet for TriBit withdrawals <asset>" account (amount_paid sent, received arrives) plus the difference as a paid expense without account (Administrative / Banking fees, vendor TriBit) — never income; withdrawals an earlier version imported as income are soft-deleted (audited). Payments mapping: `paid`/`overpaid` → confirmed crypto transaction + completed income (amount_paid in the asset, rate = amount_paid_usd / amount_paid, provider fee = service_fee_usd, network fee = fee); `partial` → confirming (not income yet); `created`/`canceled` only update existing records. Asset = currency code before `_` (USDT_TRC20 → USDT, network TRC20). Each asset gets a "TriBit <asset>" provider account and a USD rate for the day. Idempotent per invoice (`imported_records` + advisory lock); test-mode invoices skipped unless enabled; records the user deleted are not re-imported.

**METRA AI** (`apps/api/src/integrations/metra-ai/`). METRA's read-only export `GET <METRA>/api/finance-hub/export?from&to` (≤ 31 days, `Authorization: Bearer <token>`, defined in METRA `backend/routers/finance_hub.py`). Settings: address (default `https://app.metra-ai.org`), token (AES-256-GCM like TriBit's keys), start date. Sync every 30 minutes and on demand; later runs re-read the last 3 days. Stored in `metra_topups` (each top-up with the METRA customer and the TriBit invoice / order id — **not income**: METRA's top-ups ARE TriBit invoices, TriBit already imports the money), `metra_spend_daily` (balance spending per day × METRA ledger kind, 1 coin = 1 USD) and `metra_ai_usage_daily` (AI calls per day × model, surfaces `posts` and `crm`, provider cost). A window's daily rows are replaced on re-sync; CRM rows are kept when METRA reports the CRM unavailable. One `import` audit entry per window. Page «METRA AI» (`/metra`, `GET /api/metra?from&to`). ⚠️ Never put the hub's TriBit notification URL into METRA's TriBit project — that URL credits METRA customer balances; the 10-minute sync is enough there.

**Interface language.** `apps/web/src/lib/i18n.ts`: English source strings are the keys, `locales/ru.ts` holds translations; missing keys fall back to English. Locale = `localStorage['metra.locale']`, else browser language; switching reloads the page. API messages are translated client-side by pattern (`tServer`). Default reference names (categories, departments) are stored in English — cost areas match on them — and translated only for display (`tName`).

## 6. Roles
`owner`, `admin`, `member` can create/edit; `viewer` is read-only. Audit history is visible to owner/admin.

## 7. Phase plan
| Phase | Scope | Status |
|---|---|---|
| 1 | Project setup, full DB schema, auth, layout, navigation, design system, integration placeholders | ✅ Done |
| 2 | Overview dashboard, Finance (accounts, transfers, crypto), Income, Expenses, Categories, manual entry, CSV import | ✅ Done |
| 3 | Recurring expenses, planned expenses, budgets, forecasts | ✅ Done |
| 4 | Customers, Products, SaaS analytics (no sales pipeline: this is a finance tool) | ✅ Done |
| 5 | Marketing, Content, Infrastructure, Team & Salaries, Partners & Profit distributions | ✅ Done |
| 6 | Reports (P&L, cash flow, period comparison), CSV exports, financial alerts; RU/EN interface | ✅ Done |
| 7 | TriBit adapter ✅ (from official docs); METRA AI adapter ✅ (METRA's read-only export) | ✅ Done |
