// Sprint participation is independent of the people and teams allowed to read a board. A
// participant may be left out of the sprint's capacity and stay in the sprint (owner, 2026-12-04;
// apps/api/src/capacity/capacity-groups.ts).
import { boolean, index, pgTable, primaryKey } from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { boards } from './boards.js';
import { companyId, users } from './org.js';

export const sprintParticipants = pgTable(
  'sprint_participants',
  {
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    /** "Conta na capacidade do sprint": off, the person's hours and work are apart. */
    isCountedInCapacity: boolean('is_counted_in_capacity').notNull().default(true),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.boardId, t.userId] }),
    index('sprint_participants_user_id_idx').on(t.userId),
  ],
);
