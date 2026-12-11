// Board chain rules (spec §22, changed 2026-11-28): "when a task of type X is created on this
// board, its chain is Y then Z". One row per step of a rule; the rule of a trigger type on a board
// is its rows in `position` order. This is the first §7 board rule action, kept in its own table
// until the general rule builder exists.
import { sql } from 'drizzle-orm';
import { check, integer as int, pgTable, unique } from 'drizzle-orm/pg-core';
import { boards } from './boards.js';
import { at, id, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { taskTypes } from './tasks.js';

export const boardChainRules = pgTable(
  'board_chain_rules',
  {
    id: id(),
    companyId: companyId(),
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    /** The type of the new task the rule is for. */
    triggerTypeId: ulid('trigger_type_id')
      .notNull()
      .references(() => taskTypes.id),
    /** The step's place in the chain, from 0. */
    position: int('position').notNull(),
    /** The follow-up's type. */
    typeId: ulid('type_id')
      .notNull()
      .references(() => taskTypes.id),
    /** The most the follow-up should take; null is no limit. Copied onto each task's chain. */
    maxDurationMinutes: int('max_duration_minutes'),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    unique('board_chain_rules_step_unique').on(t.boardId, t.triggerTypeId, t.position),
    unique('board_chain_rules_type_unique').on(t.boardId, t.triggerTypeId, t.typeId),
    check('board_chain_rules_position_check', sql`${t.position} >= 0`),
    check('board_chain_rules_max_duration_check', sql`${t.maxDurationMinutes} > 0`),
  ],
);

/**
 * Boards whose chain rules were saved and whose existing tasks are still to be brought in line
 * (owner, 2026-12-11): one row per board, written with the rules and removed by the worker when it
 * is done (apps/worker/src/chain-rule-updates.ts). Work waiting to be done, like the outbox, not
 * history: the history is `board.chain_rules_set` and each task's `task.chain_set`.
 */
export const boardChainRuleUpdates = pgTable('board_chain_rule_updates', {
  boardId: ulid('board_id')
    .primaryKey()
    .references(() => boards.id, { onDelete: 'cascade' }),
  companyId: companyId(),
  /** New with every save: a save during the worker's pass leaves the board waiting again. */
  requestId: ulid('request_id').notNull(),
  /** Who saved the rules; the tasks' Registro names them. Null: not a person (a service). */
  requestedBy: ulid('requested_by').references(() => users.id),
  requestedAt: at('requested_at').notNull(),
});
