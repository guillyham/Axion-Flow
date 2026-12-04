// Each person's own order of their tasks (Eu › Tarefas para mim › Por prioridade), the copy of
// Runrun.it's per-person priority list. A preference, not something people count: it has no
// report_* view (docs/database.md, "Tabelas sem visão").
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, unique } from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { users } from './org.js';
import { tasks } from './tasks.js';

/**
 * One row per person and task they placed: `position` 1 is the most important. The order is
 * replaced whole on every save, so `saved_at` is when the person last saved it. The rows go with
 * the task or the person.
 */
export const personalTaskPriorities = pgTable(
  'personal_task_priorities',
  {
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    savedAt: at('saved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.taskId] }),
    unique('personal_task_priorities_position_unique').on(t.userId, t.position),
    check('personal_task_priorities_position_positive', sql`${t.position} > 0`),
    index('personal_task_priorities_task_id_idx').on(t.taskId),
  ],
);
