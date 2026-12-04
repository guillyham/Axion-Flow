import { ciText as text, ciVarchar as varchar } from './columns.js';
import { boolean, date, pgTable } from 'drizzle-orm/pg-core';
import { at, id, timestamps, ulid } from './columns.js';
import { companyId } from './org.js';

export const clients = pgTable('clients', {
  id: id(),
  companyId: companyId(),
  name: varchar('name', { length: 255 }).notNull(),
  /** Runrun.it's "Código" (its `custom_field`), as people typed it; null when there is none. */
  code: varchar('code', { length: 100 }),
  isActive: boolean('is_active').notNull().default(true),
  ...timestamps(),
});

export const projects = pgTable('projects', {
  id: id(),
  companyId: companyId(),
  clientId: ulid('client_id')
    .notNull()
    .references(() => clients.id),
  name: varchar('name', { length: 255 }).notNull(),
  isClosed: boolean('is_closed').notNull().default(false),
  /** When the project was closed (Runrun.it's "Data de entrega"); null while it is open. */
  closedAt: at('closed_at'),
  /** Sanitized HTML, as a task's description (apps/api/src/commands/description.ts). */
  description: text('description'),
  /** The day work on the project starts ("Data de início"); null when nobody set one. */
  startsOn: date('starts_on', { mode: 'string' }),
  /** The day the project should be delivered ("Data de entrega desejada"). */
  desiredDueOn: date('desired_due_on', { mode: 'string' }),
  /**
   * Runrun.it's "Visível para todos" (true) or "Apenas usuários selecionados" (false). When false,
   * only the people and teams in `project_viewers` / `project_viewer_teams` and those who manage
   * projects see it (visibility.ts).
   */
  isVisibleToEveryone: boolean('is_visible_to_everyone').notNull().default(true),
  ...timestamps(),
});
