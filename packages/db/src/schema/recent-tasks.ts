// Tarefas recentes (owner request 2026-12-11): the last tasks each person opened, for the clock in
// the top bar. Bookkeeping about one person, not task history: written without a command or an
// event (apps/api/src/recent-tasks/recent-tasks.ts says why). Private to the person: no report_*
// view and no grant to the report reader (docs/database.md, "Tabelas sem visão").
import { index, pgTable, primaryKey } from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { users } from './org.js';
import { tasks } from './tasks.js';

/**
 * One row per person and task they opened, `opened_at` the last time. At most
 * `RECENT_TASKS_KEPT` per person: each opening removes the oldest beyond it. The rows go with the
 * task or the person.
 */
export const recentTasks = pgTable(
  'recent_tasks',
  {
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    openedAt: at('opened_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.taskId] }),
    // The person's list, newest first, and the trimming of the oldest.
    index('recent_tasks_user_id_opened_at_idx').on(t.userId, t.openedAt.desc()),
    // Deleting a task removes its rows.
    index('recent_tasks_task_id_idx').on(t.taskId),
  ],
);
