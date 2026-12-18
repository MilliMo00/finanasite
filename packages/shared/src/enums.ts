/**
 * Canonical enumerations shared by the API, database schema and UI.
 * The database uses the same string values (pg enums are generated from these arrays).
 */

/** Where a record came from. Every financial record carries one. */
export const RECORD_SOURCES = ['manual', 'csv_import', 'metra_ai_api', 'tribit_api', 'other'] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];
export const RECORD_SOURCE_LABELS: Record<RecordSource, string> = {
  manual: 'Manual',
  csv_import: 'CSV Import',
  metra_ai_api: 'METRA AI API',
  tribit_api: 'TriBit API',
  other: 'Other',
};

export const USER_ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ASSET_KINDS = ['fiat', 'crypto'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const CATEGORY_KINDS = ['income', 'expense'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const ACCOUNT_TYPES = ['bank', 'cash', 'crypto_wallet', 'payment_provider', 'card', 'other'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const PAYMENT_METHODS = ['bank_transfer', 'card', 'crypto', 'cash', 'paypal', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Income (payment) lifecycle. Only `completed` counts as recognised revenue. */
export const PAYMENT_STATUSES = ['pending', 'completed', 'failed', 'refunded', 'partially_refunded', 'cancelled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** A payment row is either money in (`payment`) or money returned (`refund`, linked to the original). */
export const PAYMENT_KINDS = ['payment', 'refund'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const EXPENSE_STATUSES = ['paid', 'pending', 'void'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const CUSTOMER_STATUSES = ['lead', 'trial', 'active', 'past_due', 'cancelled', 'churned'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'paused', 'cancelled', 'expired'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const PRICING_MODELS = ['subscription', 'one_time', 'usage', 'custom'] as const;
export type PricingModel = (typeof PRICING_MODELS)[number];

export const PRODUCT_STATUSES = ['active', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Billing intervals for recurring expenses and subscriptions. `custom` uses interval_count + custom unit (days). */
export const BILLING_INTERVALS = ['weekly', 'monthly', 'quarterly', 'semi_annually', 'annually', 'custom'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const RECURRING_STATUSES = ['active', 'paused', 'cancelled'] as const;
export type RecurringStatus = (typeof RECURRING_STATUSES)[number];

/** Expected occurrence of a recurring expense. Never counted as an expense until `paid` (linked to a real expense row). */
export const OCCURRENCE_STATUSES = ['expected', 'paid', 'skipped'] as const;
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];

export const PLANNED_EXPENSE_STATUSES = ['planned', 'approved', 'due', 'paid', 'cancelled'] as const;
export type PlannedExpenseStatus = (typeof PLANNED_EXPENSE_STATUSES)[number];

export const CRYPTO_PAYMENT_STATUSES = ['pending', 'confirming', 'confirmed', 'failed', 'refunded', 'expired'] as const;
export type CryptoPaymentStatus = (typeof CRYPTO_PAYMENT_STATUSES)[number];

export const SETTLEMENT_STATUSES = ['unsettled', 'pending', 'settled', 'failed'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'completed', 'cancelled'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_OUTCOMES = ['worked', 'did_not_work', 'unclear'] as const;
export type CampaignOutcome = (typeof CAMPAIGN_OUTCOMES)[number];

export const PROJECT_STATUSES = ['planned', 'in_progress', 'completed', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const EMPLOYMENT_TYPES = ['employee', 'contractor', 'freelancer', 'partner'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYEE_STATUSES = ['active', 'inactive'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const DISTRIBUTION_STATUSES = ['draft', 'approved', 'paid', 'cancelled'] as const;
export type DistributionStatus = (typeof DISTRIBUTION_STATUSES)[number];

export const INTEGRATION_PROVIDERS = ['metra_ai', 'tribit'] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const INTEGRATION_STATUSES = ['not_connected', 'connected', 'sync_error'] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const SYNC_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;
export type SyncRunStatus = (typeof SYNC_RUN_STATUSES)[number];

export const IMPORT_BATCH_STATUSES = ['pending', 'completed', 'failed'] as const;
export type ImportBatchStatus = (typeof IMPORT_BATCH_STATUSES)[number];

export const AUDIT_ACTIONS = ['create', 'update', 'delete', 'restore', 'login', 'logout', 'import', 'export'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const FORECAST_SCENARIOS = ['conservative', 'base', 'aggressive'] as const;
export type ForecastScenario = (typeof FORECAST_SCENARIOS)[number];

/** Human-readable label for any snake_case enum value. */
export function enumLabel(value: string): string {
  if (value in RECORD_SOURCE_LABELS) return RECORD_SOURCE_LABELS[value as RecordSource];
  const s = value.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
