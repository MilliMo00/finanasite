import { check, date, index, pgTable, text } from 'drizzle-orm/pg-core';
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
    notes: text('notes'),
    createdBy: createdByRef(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index('campaigns_org_idx').on(t.organizationId),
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
