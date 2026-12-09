import { ciVarchar as varchar } from './columns.js';
// Boards, their members, the teams they are open to, and their stages. What belongs to a board
// goes with it (`ON DELETE CASCADE`); a board or stage that still has tasks cannot be deleted
// (spec §28).
import { stageTimeBehaviours } from '@rr/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  unique,
} from 'drizzle-orm/pg-core';
import { at, id, position, timestamps, ulid } from './columns.js';
import { companyId, teams, users } from './org.js';

export const boards = pgTable('boards', {
  id: id(),
  companyId: companyId(),
  name: varchar('name', { length: 255 }).notNull(),
  /**
   * A locked board accepts nothing new: no task, no column, no task moved or cloned into it
   * (Quadros › ⋯ › Bloquear). The tasks already on it can still be worked on.
   */
  isLocked: boolean('is_locked').notNull().default(false),
  isSprint: boolean('is_sprint').notNull().default(false),
  /**
   * The sprint's first and last day, in the company's time zone (Quadros › ⋯ › Datas do sprint).
   * Null until someone sets them; the sprint charts then infer the period from the board's tasks
   * (apps/api/src/charts/sprint-period.ts).
   */
  sprintStartsOn: date('sprint_starts_on', { mode: 'string' }),
  sprintEndsOn: date('sprint_ends_on', { mode: 'string' }),
  ...timestamps(),
});

export const boardMembers = pgTable(
  'board_members',
  {
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: companyId(),
    isAdmin: boolean('is_admin').notNull().default(false),
    ...timestamps(),
  },
  (t) => [primaryKey({ columns: [t.boardId, t.userId] })],
);

/**
 * The teams a board is open to (Quadros › ⋯ › Acesso › Equipes): everyone in any of them sees the
 * board, besides its own people (`board_members`) and the company's admins (visibility.ts). A
 * board may have none, one or several. The rows go with the board; a team is taken off its boards
 * by `teams.delete` (one `board.team_removed` each) before it goes.
 */
export const boardTeams = pgTable(
  'board_teams',
  {
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    teamId: ulid('team_id')
      .notNull()
      .references(() => teams.id),
    companyId: companyId(),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.boardId, t.teamId] }),
    index('board_teams_team_id_idx').on(t.teamId),
  ],
);

/**
 * The boards a person starred (★ in the board switcher), listed first there. Each person's own;
 * the rows go with the board or the person.
 */
export const boardFavourites = pgTable(
  'board_favourites',
  {
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.boardId] }),
    index('board_favourites_board_id_idx').on(t.boardId),
  ],
);

export const boardStagesTimeBehaviourEnum = pgEnum(
  'board_stages_time_behaviour',
  stageTimeBehaviours,
);

export const boardStages = pgTable(
  'board_stages',
  {
    id: id(),
    companyId: companyId(),
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    position: position('position').notNull(),
    /** What the stage does to the time of the tasks in it (spec §19). */
    timeBehaviour: boardStagesTimeBehaviourEnum('time_behaviour').notNull().default('not_counting'),
    /**
     * The Backlog every board is created with: first, `not_counting`, never moved nor given another
     * time behaviour. It can be renamed or removed (owner, 2026-12-03).
     */
    isFixed: boolean('is_fixed').notNull().default(false),
    /**
     * A `done` stage where dropped work goes (Runrun.it's "Abortada", spec §22): it counts as
     * delivered, but moving a task there never offers its next follow-up. Only `done` stages.
     */
    isAborted: boolean('is_aborted').notNull().default(false),
    /**
     * Organizar coluna's "Automático" (owner request 2026-12-09): every task that enters the column
     * goes to its place in the board's order (`board_organize_order`) instead of the bottom.
     */
    isOrganizedAutomatically: boolean('is_organized_automatically').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    unique('board_stages_board_position_unique').on(t.boardId, t.position),
    // Only a `done` stage can be aborted (spec §22).
    check(
      'board_stages_aborted_is_done_check',
      sql`not ${t.isAborted} or ${t.timeBehaviour} = 'done'`,
    ),
  ],
);
