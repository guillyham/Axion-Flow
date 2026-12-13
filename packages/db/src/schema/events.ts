import { ciVarchar as varchar } from './columns.js';
import {
  ACTIVITY_LOG_CHANGED_FIELDS,
  ACTIVITY_LOG_EVENT_TYPES,
  ACTIVITY_LOG_LEFT_OUT_VALUES,
} from '@rr/shared';
import { sql, type SQL } from 'drizzle-orm';
import { bigint, index, jsonb as json, pgTable } from 'drizzle-orm/pg-core';
import { at, byteVarchar, ulid } from './columns.js';
import { companyId } from './org.js';

/**
 * The events that put a task on a board or take it off one: created or imported there, moved,
 * deleted. A condition on `events`, written out so it can be the predicate of
 * `events_task_board_idx` and repeated word for word by the queries that use it.
 */
export const isTaskPlacementEvent = sql`entity_type = 'task' AND type IN ('task.created', 'task.imported', 'task.moved', 'task.deleted')`;

/**
 * A task's move between stages. A condition on `events`, written out so it can be the predicate
 * of `events_task_moves_idx` and repeated word for word by the queries that use it.
 */
export const isTaskMove = sql`type = 'task.moved'`;

/**
 * The task events the sprint charts read (apps/api/src/charts/task-histories.ts): those that put
 * a task on a board, move it or take it off, and the changes to its estimate or title. Leaves out
 * every other change (a description saved, a due date): description autosaves carry the whole
 * text twice and were half of a sprint's history (docs/reports/2026-12-10-sprint-screens-load.md).
 * A condition on `events`, written out so it can be the predicate of `events_task_chart_idx` and
 * repeated word for word by the queries that use it.
 */
export const isTaskChartEvent = sql`entity_type = 'task' AND (type IN ('task.created', 'task.imported', 'task.moved', 'task.deleted') OR (type = 'task.updated' AND (payload -> 'after') ?| ARRAY['estimateMinutes', 'title']))`;

/** `'a', 'b'` for a list of plain words, written into SQL (event types and field names). */
function quotedList(words: readonly string[]): string {
  return words.map((word) => `'${word}'`).join(', ');
}

/**
 * The events Configurações › Log de atividades lists (packages/shared/src/activity-log.ts): the
 * types it lists; of those it lists only when certain fields changed, the rows where one of them
 * did; and of those it lists except for some payload values, the rows without them. Built from
 * that module, so the list lives in one place; a change to the list changes this text, and the
 * migration test then asks for a migration rebuilding `events_activity_log_idx`. A condition on
 * `events`, the predicate of that index and repeated word for word by the query.
 */
function activityLogCondition(): SQL {
  const always = ACTIVITY_LOG_EVENT_TYPES.filter(
    (type) => !(type in ACTIVITY_LOG_CHANGED_FIELDS) && !(type in ACTIVITY_LOG_LEFT_OUT_VALUES),
  );
  const someFieldsOnly = Object.entries(ACTIVITY_LOG_CHANGED_FIELDS).map(
    ([type, fields]) =>
      `(type = '${type}' AND (payload -> 'after') ?| ARRAY[${quotedList(fields ?? [])}])`,
  );
  const someValuesLeftOut = Object.entries(ACTIVITY_LOG_LEFT_OUT_VALUES).map(([type, leftOut]) => {
    const value = `COALESCE(payload ->> '${leftOut!.field}', '')`;
    return `(type = '${type}' AND ${value} NOT IN (${quotedList(leftOut!.values)}))`;
  });
  const conditions = [`type IN (${quotedList(always)})`, ...someFieldsOnly, ...someValuesLeftOut];
  return sql.raw(`(${conditions.join(' OR ')})`);
}

export const isActivityLogEvent = activityLogCondition();

/**
 * Every board a task placement event names, as a text array: where the task was created or
 * imported (`after.boardId`, `before.boardId`), moved to or from (`toBoardId`, `fromBoardId`),
 * deleted from (`boardId`). Indexed by `events_task_board_idx`, so the sprint charts find the
 * tasks that were ever on a board without reading every event of the company (0.36 s with 80,000
 * tasks, 2 s with 800,000: docs/reports/2026-12-03-scale-simulation.md, G). A query uses the
 * index when it repeats this expression and `isTaskPlacementEvent`, with `@> ARRAY[board id]`.
 */
export const boardIdsOfTaskPlacement = sql`(ARRAY[payload #>> '{after,boardId}', payload #>> '{before,boardId}', payload ->> 'toBoardId', payload ->> 'fromBoardId', payload ->> 'boardId'])`;

/**
 * Permanent history and outbox. Rows are never deleted and never updated, except `dispatched_at`,
 * which belongs to the worker. `seq` gives the insert order (commit order can differ slightly).
 */
export const events = pgTable(
  'events',
  {
    id: ulid('id').primaryKey(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().notNull().unique(),
    companyId: companyId(),
    type: varchar('type', { length: 64 }).notNull(),
    entityType: varchar('entity_type', { length: 64 }).notNull(),
    entityId: ulid('entity_id').notNull(),
    actorType: varchar('actor_type', { length: 32 }).notNull(),
    actorId: byteVarchar('actor_id', { length: 64 }).notNull(),
    causationId: ulid('causation_id'),
    /**
     * The personal automation whose run wrote this event, null for everything else. Rules never
     * react to these events, so one rule's effects cannot start another (no loops).
     */
    automationId: ulid('automation_id'),
    payload: json('payload').$type<unknown>().notNull(),
    occurredAt: at('occurred_at').notNull(),
    dispatchedAt: at('dispatched_at'),
    /**
     * The task an event of a comment, file or notification is about, read from its payload
     * (`taskId`, or `after.taskId`); null for others. Computed by PostgreSQL, never written. With it
     * the task log finds the history of files and comments deleted since (spec §28).
     */
    taskId: ulid('task_id').generatedAlwaysAs(
      sql`coalesce(payload->>'taskId', payload->'after'->>'taskId')`,
    ),
  },
  (t) => [
    index('events_dispatched_seq_idx').on(t.dispatchedAt, t.seq),
    // The history of one entity, in order: the task log (Registro) reads it this way.
    index('events_entity_seq_idx').on(t.entityId, t.seq),
    index('events_task_seq_idx').on(t.taskId, t.seq),
    // The tasks ever on a board, for the sprint charts (apps/api/src/charts/task-histories.ts).
    index('events_task_board_idx')
      .using('gin', boardIdsOfTaskPlacement)
      .where(isTaskPlacementEvent),
    // When each task last moved (Equipes: what someone is working on now, what they delivered),
    // from the moves alone, without reading the rest of each task's history (its creation,
    // assignments and changes) to find them (migration 0011).
    index('events_task_moves_idx').on(t.entityId, t.occurredAt).where(isTaskMove),
    // Each task's history as the sprint charts read it, in order, without touching the events
    // they do not draw (migration 0014).
    index('events_task_chart_idx').on(t.entityId, t.seq).where(isTaskChartEvent),
    // Configurações › Log de atividades, newest first, for one company, without reading the task
    // work that is almost all of the table (migration 0018).
    index('events_activity_log_idx').on(t.companyId, t.occurredAt, t.seq).where(isActivityLogEvent),
  ],
);
