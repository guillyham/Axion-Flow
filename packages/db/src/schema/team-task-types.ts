// Optional team specialities used by sprint suggestions. Empty across a person's teams means any type.
import { pgTable, primaryKey, index } from 'drizzle-orm/pg-core';
import { companyId, teams } from './org.js';
import { taskTypes } from './tasks.js';
import { ulid } from './columns.js';
export const teamTaskTypes = pgTable(
  'team_task_types',
  {
    companyId: companyId(),
    teamId: ulid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    taskTypeId: ulid('task_type_id')
      .notNull()
      .references(() => taskTypes.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.taskTypeId] }),
    index('team_task_types_task_type_id_idx').on(table.taskTypeId),
  ],
);
