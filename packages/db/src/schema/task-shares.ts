// Compartilhar (owner request 2026-12-09): each time someone shares a task with a person, one row.
// The share puts the task into the receiver's tabs (`users.preferences.taskTabs`), where it glows
// until they open it (`opened_at`). The row grants nothing: who sees the task is decided by its
// board and its followers (packages/db/src/visibility.ts); a share to someone who could not see the
// task made them a follower first. Written by `tasks.share` (`task.shared`) and
// `tasks.markShareOpened` (`task.share_opened`). View: report_task_shares.
import { index, pgTable } from 'drizzle-orm/pg-core';
import { at, ciVarchar, id, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { tasks } from './tasks.js';

/**
 * One person a task was shared with, by whom, with which note, and when they opened its tab (null:
 * not yet, the tab still glows). Deleting the task deletes its shares. `shared_by_user_id` is null
 * only when something other than a person shared it.
 */
export const taskShares = pgTable(
  'task_shares',
  {
    id: id(),
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    sharedWithUserId: ulid('shared_with_user_id')
      .notNull()
      .references(() => users.id),
    sharedByUserId: ulid('shared_by_user_id').references(() => users.id),
    note: ciVarchar('note', { length: 500 }),
    sharedAt: at('shared_at').notNull(),
    openedAt: at('opened_at'),
  },
  (table) => [
    index('task_shares_shared_with_user_id_task_id_idx').on(table.sharedWithUserId, table.taskId),
    index('task_shares_task_id_idx').on(table.taskId),
  ],
);
