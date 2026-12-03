export const REPORTING_CURRENCY = 'USD';

/** Assets seeded for every organization. More can be added in Settings. */
export const DEFAULT_ASSETS = [
  { code: 'USD', name: 'US Dollar', kind: 'fiat', decimals: 2 },
  { code: 'EUR', name: 'Euro', kind: 'fiat', decimals: 2 },
  { code: 'GBP', name: 'British Pound', kind: 'fiat', decimals: 2 },
  { code: 'USDT', name: 'Tether', kind: 'crypto', decimals: 6 },
  { code: 'USDC', name: 'USD Coin', kind: 'crypto', decimals: 6 },
  { code: 'BTC', name: 'Bitcoin', kind: 'crypto', decimals: 8 },
  { code: 'ETH', name: 'Ether', kind: 'crypto', decimals: 18 },
] as const;

/** Initial editable expense category tree (spec §6). */
export const DEFAULT_EXPENSE_CATEGORIES: Record<string, string[]> = {
  'CRM & Sales': ['CRM', 'Sales tools', 'Communication', 'Sales commissions'],
  Content: ['Video editing', 'Design', 'Copywriting', 'UGC', 'Content creators', 'Content tools'],
  Marketing: ['Advertising', 'Influencers', 'Affiliate commissions', 'Agencies', 'SEO', 'Marketing tools'],
  Infrastructure: ['Servers', 'Hosting', 'Domains', 'APIs', 'Development', 'Technical support'],
  AI: ['AI APIs', 'AI generation', 'AI automation'],
  Team: ['Salaries', 'Freelancers', 'Bonuses', 'Commissions', 'Contractors'],
  Software: ['Subscriptions', 'Licenses', 'Productivity tools'],
  Administrative: ['Accounting', 'Legal', 'Banking fees', 'Other'],
};

export const DEFAULT_INCOME_CATEGORIES: Record<string, string[]> = {
  'Subscriptions': [],
  'One-time sales': [],
  'Services': [],
  'Other income': [],
};

/** Budget departments (spec §8). */
export const DEFAULT_DEPARTMENTS = ['Marketing', 'Content', 'Infrastructure', 'Team', 'Software', 'Operations', 'Other'] as const;

/** Initial products (spec §11). */
export const DEFAULT_PRODUCTS = [
  { name: 'Connection Bot', pricingModel: 'subscription' },
  { name: 'Telegram Bot', pricingModel: 'subscription' },
  { name: 'Channel Autoposting', pricingModel: 'subscription' },
  { name: 'Additional Services', pricingModel: 'one_time' },
] as const;
