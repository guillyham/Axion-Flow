import { ciChar as char } from './columns.js';
// Ephemeral editor ownership, shared by API processes. Not business history or report data.
import { pgTable } from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { tasks } from './tasks.js';
import { users } from './org.js';

export const taskDescriptionEdits = pgTable('task_description_edits', {
  taskId: ulid('task_id')
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  userId: ulid('user_id')
    .notNull()
    .references(() => users.id),
  leaseId: char('lease_id', { length: 36 }).notNull(),
  expiresAt: at('expires_at').notNull(),
});
