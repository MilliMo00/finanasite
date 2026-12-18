import { check, date, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { pk, reportingCol, softDelete, timestamps } from './_helpers';
import { campaignStatus, projectStatus } from './enums';
import { createdByRef, orgRef } from './_org';

/** Marketing campaigns. Spend = expenses linked by campaign_id; acquired customers = customers.campaign_id. */
export const campaigns = pgTable(
  'campaigns',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    platform: text('platform'),
    status: campaignStatus('status').notNull().default('draft'),
    startOn: date('start_on'),
    endOn: date('end_on'),
    budgetUsd: reportingCol('budget_usd'),
    /** The strategy: what we do, for whom, why we think it works. */
    notes: text('notes'),
    /** Where it runs / where we buy it: [{ label, url }]. */
    links: jsonb('links').$type<Array<{ label: string | null; url: string }>>().notNull().default([]),
    /** The verdict once tried: worked | did_not_work | unclear. */
    outcome: text('outcome'),
    /** What we learned. */
    conclusion: text('conclusion'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('campaigns_org_idx').on(t.organizationId),
    check('campaigns_outcome_chk', sql`${t.outcome} is null or ${t.outcome} in ('worked', 'did_not_work', 'unclear')`),
    check('campaigns_budget_nonneg', sql`${t.budgetUsd} is null or ${t.budgetUsd} >= 0`),
  ],
);

/** Content production projects. Costs = expenses linked by content_project_id. */
export const contentProjects = pgTable(
  'content_projects',
  {
    id: pk(),
    organizationId: orgRef(),
    name: text('name').notNull(),
    contentType: text('content_type'),
    status: projectStatus('status').notNull().default('planned'),
    startOn: date('start_on'),
    dueOn: date('due_on'),
    budgetUsd: reportingCol('budget_usd'),
    notes: text('notes'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [index('content_projects_org_idx').on(t.organizationId)],
);

/**
 * What a strategy brought, noted by hand whenever it is seen (the effect often comes weeks later):
 * audience (subscribers, views, clicks), sign-ups, paying users, money, and a note. All optional.
 */
export const campaignResults = pgTable(
  'campaign_results',
  {
    id: pk(),
    organizationId: orgRef(),
    campaignId: uuid('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
    observedOn: date('observed_on').notNull(),
    audience: integer('audience'),
    signups: integer('signups'),
    paying: integer('paying'),
    revenueUsd: reportingCol('revenue_usd'),
    note: text('note'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('campaign_results_campaign_idx').on(t.organizationId, t.campaignId),
    check('campaign_results_nonneg', sql`coalesce(${t.audience}, 0) >= 0 and coalesce(${t.signups}, 0) >= 0 and coalesce(${t.paying}, 0) >= 0`),
  ],
);
