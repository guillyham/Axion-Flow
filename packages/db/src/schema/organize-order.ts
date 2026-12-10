// Organizar coluna (owner request 2026-12-09): the order a board's columns are organized in, such
// as "Urgente > Revisar o código > Implementação Web > Teste", one row per entry, first to last.
// The board shares it: Organizar saves it, and a column whose `is_organized_automatically` is on
// puts every task that enters it in its place in this order (apps/api/src/commands/
// organized-entry.ts). An entry is either "every urgent task" or one task type. The rows go with
// the board; task types are never deleted (they are hidden), so an entry keeps its type.
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, primaryKey, unique } from 'drizzle-orm/pg-core';
import { boards } from './boards.js';
import { at, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { taskTypes } from './tasks.js';

export const boardOrganizeOrder = pgTable(
  'board_organize_order',
  {
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    companyId: companyId(),
    /** 1 for the first entry, then 2, 3… : the tasks matching an earlier entry go higher. */
    place: integer('place').notNull(),
    /** The entry for every urgent task, whatever its type; its `task_type_id` is null. */
    isUrgent: boolean('is_urgent').notNull().default(false),
    /** The task type this entry stands for; null on the urgent entry. */
    taskTypeId: ulid('task_type_id').references(() => taskTypes.id),
    /** Who saved the board's order last, and when: Organizar replaces every row at once. */
    setBy: ulid('set_by')
      .notNull()
      .references(() => users.id),
    setAt: at('set_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.boardId, t.place] }),
    unique('board_organize_order_board_task_type_unique').on(t.boardId, t.taskTypeId),
    index('board_organize_order_task_type_id_idx').on(t.taskTypeId),
    index('board_organize_order_company_id_idx').on(t.companyId),
    // An entry is the urgent one or one type, never both nor neither.
    check(
      'board_organize_order_urgent_or_type_check',
      sql`${t.isUrgent} = (${t.taskTypeId} is null)`,
    ),
  ],
);
