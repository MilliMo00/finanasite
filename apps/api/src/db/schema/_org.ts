import { uuid } from 'drizzle-orm/pg-core';
import { organizations, users } from './core';

export const orgRef = () =>
  uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' });
export const createdByRef = () => uuid('created_by').references(() => users.id, { onDelete: 'set null' });
