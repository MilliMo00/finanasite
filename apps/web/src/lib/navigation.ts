import {
  BarChart3, Boxes, Briefcase, CalendarClock, CalendarRange, Clapperboard, FileText, Gauge, Handshake, LineChart,
  Activity, Contact, Megaphone, PiggyBank, Plug, Receipt, Repeat, Server, Settings, Sparkles, Table2, TrendingUp, Users, Wallet, type LucideIcon,
} from 'lucide-react';
import { t } from '@/lib/i18n';

export interface ModuleDef {
  path: string;
  label: string;
  icon: LucideIcon;
  /** One-line plain-language description shown in page headers. */
  description: string;
  /** Delivery phase (for modules still being built). */
  phase: number;
  /** Not in the menu (still reachable by its address). */
  hidden?: boolean;
}

export interface NavGroup {
  label: string | null;
  /** Collapsed by default; opens when one of its pages is open. */
  collapsible?: boolean;
  items: ModuleDef[];
}

/**
 * The sidebar: what is used every day stays visible; modules that are empty or occasional sit
 * under "More" (collapsed). Every module keeps its address, only its place in the menu changes.
 */
export const NAV: NavGroup[] = [
  {
    label: null,
    items: [
      { path: '/', label: t('Overview'), icon: Gauge, phase: 2, description: t('The whole business at a glance: money in, money out, profit and what is coming up.') },
      { path: '/fintable', label: t('Financial table'), icon: Table2, phase: 2, description: t('Month by month: money in, salaries, OpenRouter and AI, marketing, servers, profit, users and the AI markup.') },
      { path: '/assistant', label: t('AI assistant'), icon: Sparkles, phase: 2, description: t('Ask questions about the business and get answers from your own numbers.') },
      { path: '/metra', label: t('Users & departments'), icon: Users, phase: 7, description: t('Who uses METRA: users, CRM and Content, connections and AI models; revenue, AI cost and markup per department.') },
    ],
  },
  {
    label: t('Growth'),
    items: [
      { path: '/metrics', label: t('Metrics'), icon: Activity, phase: 7, description: t('Sign-ups and how many start paying and stay, and the traffic the teams run through METRA.') },
      { path: '/marketing', label: t('Marketing'), icon: Megaphone, phase: 5, description: t('Strategies we tried and want to try: what each cost, where we buy it, and what it brought over time.') },
    ],
  },
  {
    label: t('Money'),
    items: [
      { path: '/income', label: t('Income'), icon: TrendingUp, phase: 2, description: t('Every payment received from customers, including refunds.') },
      { path: '/expenses', label: t('Expenses'), icon: Receipt, phase: 2, description: t('Every payment the business has made, by category and department.') },
      { path: '/finance', label: t('Accounts & balances'), icon: Wallet, phase: 2, description: t('Accounts, cash balance, transfers between accounts and crypto payments.') },
      { path: '/recurring', label: t('Recurring Expenses'), icon: Repeat, phase: 3, description: t('Subscriptions and regular bills, with upcoming payment dates.') },
    ],
  },
  {
    label: t('Team & owners'),
    items: [
      { path: '/team', label: t('Team & Salaries'), icon: Briefcase, phase: 5, description: t('Team members, salaries, bonuses and contractor payments.') },
      { path: '/partners', label: t('Partners & Profit'), icon: Handshake, phase: 5, description: t('Partner shares, contributions and transparent profit distributions.') },
    ],
  },
  {
    label: t('Planning'),
    items: [
      { path: '/forecast', label: t('Financial Forecast'), icon: LineChart, phase: 3, description: t('3–36 month projections in conservative, base and aggressive scenarios.') },
      { path: '/reports', label: t('Reports'), icon: FileText, phase: 6, description: t('Profit & loss, cash flow and exportable financial reports.') },
    ],
  },
  {
    label: t('More'),
    collapsible: true,
    items: [
      { path: '/infrastructure', label: t('Tech'), icon: Server, phase: 5, description: t('Servers, hosting, domains, APIs and other technical costs.') },
      { path: '/saas', label: t('SaaS Analytics'), icon: BarChart3, phase: 4, description: t('MRR, churn, LTV, CAC and other subscription metrics — explained simply.') },
      { path: '/customers', label: t('Customers'), icon: Contact, phase: 4, hidden: true, description: t('Paying customers, their subscriptions, payment history and lifetime revenue.') },
      { path: '/products', label: t('Products'), icon: Boxes, phase: 4, hidden: true, description: t('Revenue, customers and profitability per product.') },
      { path: '/planned', label: t('Planned Expenses'), icon: CalendarClock, phase: 3, description: t('Future costs you expect to pay. They never affect actual profit until paid.') },
      { path: '/budgets', label: t('Budgets'), icon: PiggyBank, phase: 3, description: t('Monthly spending limits per department compared with actual spending.') },
      { path: '/content', label: t('Content Production'), icon: Clapperboard, phase: 5, description: t('Content projects, creators and production costs.') },
      { path: '/integrations', label: t('Integrations'), icon: Plug, phase: 1, description: t('Connections to external systems. The app works fully without them.') },
      { path: '/settings', label: t('Settings'), icon: Settings, phase: 1, description: t('Your profile, organization and audit history.') },
    ],
  },
];

export const ALL_MODULES = NAV.flatMap((g) => g.items);
export const moduleByPath = (path: string) => ALL_MODULES.find((m) => m.path === path);

export const QUICK_ACTIONS = [
  { label: t('Add Income'), path: '/income?new=1', icon: TrendingUp },
  { label: t('Add Expense'), path: '/expenses?new=1', icon: Receipt },
  { label: t('Add Recurring Expense'), path: '/recurring?new=1', icon: Repeat },
  { label: t('Add Planned Expense'), path: '/planned?new=1', icon: CalendarRange },
] as const;
