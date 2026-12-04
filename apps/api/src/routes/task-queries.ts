import { foldedLike as like } from '@rr/db';
// The task queries behind `GET /tasks` and `GET /boards/:id/task-counts`: a page of tasks in
// either order, and a board's count per column, both narrowed by the board's filters (the rules
// are in packages/shared/src/schemas/task-filters.ts). What the actor may see is decided by
// `visibleTasks` (packages/db/src/visibility.ts), which both apply. They are built here, not
// awaited, so the routes run them and board-paging.explain.test.ts checks their plans.
import {
  boardStages,
  projects,
  taskAssignees,
  taskFollowers,
  taskTags,
  tasks,
  visibleTasks,
  visibleTasksOfBoard,
  type Db,
} from '@rr/db';
import type {
  Actor,
  DateRange,
  StageKind,
  TaskFilters,
  TaskListOrder,
  TaskResponse,
} from '@rr/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  gt,
  inArray,
  isNull,
  lt,
  not,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import {
  afterCursor,
  beforeCursorNewestFirst,
  numericCursorKey,
  type Cursor,
  type PageRequest,
} from '../http/pagination.js';

// Both conditions below are `IN (subquery)` on purpose: PostgreSQL can then start from the small side
// (a board's few stages, a person's assignments) and read only the tasks they lead to. A
// `NOT IN` or an `EXISTS` made it read every task of the board, or of the company, and check each
// one (board-paging.explain.test.ts).

/**
 * Tasks in the stages of this kind: done (delivered, aborted) or open (every other). Given the
 * board, only its stages, so PostgreSQL reads just the tasks of those few stages.
 */
function inStagesOfKind(db: Db, kind: StageKind, boardId: string | undefined): SQL {
  const isDone = eq(boardStages.timeBehaviour, 'done');
  const stageIds = db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(
      and(
        kind === 'done' ? isDone : not(isDone),
        boardId === undefined ? undefined : eq(boardStages.boardId, boardId),
      ),
    );
  return inArray(tasks.stageId, stageIds);
}

/**
 * Tasks this person follows (through `task_followers_user_id_idx`). Like `assignedToAnyOf`, the
 * ids come as an array, so the person's few hundred tasks are looked up by primary key.
 */
function followedBy(db: Db, userId: string): SQL {
  const followedTaskIds = db
    .select({ taskId: taskFollowers.taskId })
    .from(taskFollowers)
    .where(eq(taskFollowers.userId, userId));
  return sql`${tasks.id} = any(array(${followedTaskIds}))`;
}

/**
 * Tasks with any of these people among their assignees. The ids come as an array
 * (`id = any(array(...))`), which PostgreSQL looks up in the primary key one by one: as
 * `id IN (subquery)` it hash-joined against every task of the company instead, hashing each id
 * through the rr_ci collation, 440 ms against 29 ms for Eu's list of a person with 1,500 tasks in a
 * company of 80,000 (docs/reports/2026-12-03-scale-simulation.md).
 */
function assignedToAnyOf(db: Db, userIds: readonly string[]): SQL {
  const assignedTaskIds = db
    .select({ taskId: taskAssignees.taskId })
    .from(taskAssignees)
    .where(inArray(taskAssignees.userId, [...userIds]));
  return sql`${tasks.id} = any(array(${assignedTaskIds}))`;
}

/** Tasks carrying any of these tags. */
function taggedWithAnyOf(db: Db, tagIds: readonly string[]): SQL {
  const taggedTaskIds = db
    .select({ taskId: taskTags.taskId })
    .from(taskTags)
    .where(inArray(taskTags.tagId, [...tagIds]));
  return inArray(tasks.id, taggedTaskIds);
}

/** Tasks whose project belongs to any of these clients (a task without a project has no client). */
function ofAnyClient(db: Db, clientIds: readonly string[]): SQL {
  const projectIds = db
    .select({ id: projects.id })
    .from(projects)
    .where(inArray(projects.clientId, [...clientIds]));
  return inArray(tasks.projectId, projectIds);
}

function inRange(column: AnyColumn, range: DateRange): SQL | undefined {
  if (range.none) return isNull(column);
  return and(
    range.from === null ? undefined : gte(column, range.from),
    range.until === null ? undefined : lt(column, range.until),
  );
}

/** `word` as a LIKE pattern that finds it anywhere: its `%`, `_` and `\` are taken literally. */
function containing(word: string): string {
  const literal = word.replace(/[\\%_]/g, (character) => `\\${character}`);
  return `%${literal}%`;
}

/**
 * Every word in the task's number or title. The connection's collation (rr_ci,
 * packages/db/src/client.ts) ignores case and accents, so "analise" finds "Análise".
 */
function matchingSearch(words: readonly string[]): (SQL | undefined)[] {
  return words.map((word) => {
    const pattern = containing(word);
    return or(like(tasks.title, pattern), like(sql`CAST(${tasks.number} AS TEXT)`, pattern));
  });
}

/**
 * The WHERE conditions for the filters given (none for a filter left out), on the tasks of
 * `boardId` when the query is about one board.
 */
export function taskFilterConditions(
  db: Db,
  filters: TaskFilters,
  boardId: string | undefined,
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [];
  if (filters.createdBy !== undefined) conditions.push(eq(tasks.createdBy, filters.createdBy));
  if (filters.boardIds !== undefined) conditions.push(inArray(tasks.boardId, filters.boardIds));
  if (filters.stageIds !== undefined) conditions.push(inArray(tasks.stageId, filters.stageIds));
  if (filters.followerIds !== undefined) {
    const followedTaskIds = db
      .select({ taskId: taskFollowers.taskId })
      .from(taskFollowers)
      .where(inArray(taskFollowers.userId, filters.followerIds));
    conditions.push(inArray(tasks.id, followedTaskIds));
  }
  if (filters.stageKind !== undefined) {
    conditions.push(inStagesOfKind(db, filters.stageKind, boardId));
  }
  if (filters.assignedTo !== undefined) {
    conditions.push(assignedToAnyOf(db, [filters.assignedTo]));
  }
  if (filters.followedBy !== undefined) conditions.push(followedBy(db, filters.followedBy));
  if (filters.assigneeIds !== undefined) conditions.push(assignedToAnyOf(db, filters.assigneeIds));
  if (filters.creatorIds !== undefined) {
    conditions.push(inArray(tasks.createdBy, filters.creatorIds));
  }
  if (filters.projectIds !== undefined) {
    conditions.push(inArray(tasks.projectId, filters.projectIds));
  }
  if (filters.clientIds !== undefined) conditions.push(ofAnyClient(db, filters.clientIds));
  if (filters.typeIds !== undefined) conditions.push(inArray(tasks.typeId, filters.typeIds));
  if (filters.tagIds !== undefined) conditions.push(taggedWithAnyOf(db, filters.tagIds));
  if (filters.urgent !== undefined) conditions.push(eq(tasks.isUrgent, filters.urgent));
  if (filters.due !== undefined) conditions.push(inRange(tasks.desiredDueAt, filters.due));
  if (filters.start !== undefined) conditions.push(inRange(tasks.desiredStartAt, filters.start));
  if (filters.created !== undefined) conditions.push(inRange(tasks.createdAt, filters.created));
  if (filters.updated !== undefined) conditions.push(inRange(tasks.updatedAt, filters.updated));
  if (filters.search !== undefined) conditions.push(...matchingSearch(filters.search));
  return conditions;
}

export type TaskPageRequest = PageRequest & {
  boardId?: string | undefined;
  stageId?: string | undefined;
  order: TaskListOrder;
  filters: TaskFilters;
};

/** One page of the tasks the actor sees (and one row more, to tell whether a page follows). */
export function taskPageQuery(db: Db, actor: Actor, page: TaskPageRequest) {
  const dateColumn = dateColumnForOrder(page.order);
  let cursorCondition: SQL | undefined;
  let order = [asc(tasks.position), asc(tasks.id)];
  if (page.order === 'due') {
    cursorCondition = afterDueCursor(page.cursor);
    order = [asc(sql`${tasks.desiredDueAt} is null`), asc(tasks.desiredDueAt), asc(tasks.id)];
  } else if (page.order === 'number') {
    cursorCondition =
      page.cursor === null ? undefined : gt(tasks.number, numericCursorKey(page.cursor));
    order = [asc(tasks.number)];
  } else if (dateColumn) {
    cursorCondition = beforeCursorNewestFirst(dateColumn, tasks.id, page.cursor);
    order = [desc(dateColumn), desc(tasks.id)];
  } else {
    cursorCondition = afterCursor(tasks.position, tasks.id, page.cursor);
  }
  return db
    .select()
    .from(tasks)
    .where(
      and(
        visibleTasks(db, actor),
        page.boardId === undefined ? undefined : eq(tasks.boardId, page.boardId),
        page.stageId === undefined ? undefined : eq(tasks.stageId, page.stageId),
        ...taskFilterConditions(db, page.filters, page.boardId),
        cursorCondition,
      ),
    )
    .orderBy(...order)
    .limit(page.limit + 1);
}

const NO_DUE_DATE_KEY = Date.parse('9999-12-31T00:00:00Z');

function dateColumnForOrder(order: TaskListOrder) {
  if (order === 'newestInStage') return tasks.enteredStageAt;
  if (order === 'newestCreated') return tasks.createdAt;
  if (order === 'newestUpdated') return tasks.updatedAt;
  return null;
}

/** Due dates ascend with undated tasks last; the id breaks ties on every page. */
function afterDueCursor(cursor: Cursor | null): SQL | undefined {
  if (cursor === null) return undefined;
  const key = numericCursorKey(cursor);
  if (key === NO_DUE_DATE_KEY) return and(isNull(tasks.desiredDueAt), gt(tasks.id, cursor.id));
  const at = new Date(key);
  return or(
    gt(tasks.desiredDueAt, at),
    and(eq(tasks.desiredDueAt, at), gt(tasks.id, cursor.id)),
    isNull(tasks.desiredDueAt),
  );
}

export function taskPageSortKey(task: TaskResponse, order: TaskListOrder): string | number {
  if (order === 'number') return task.number;
  if (order === 'due')
    return task.desiredDueAt === null ? NO_DUE_DATE_KEY : Date.parse(task.desiredDueAt);
  if (order === 'newestCreated') return Date.parse(task.createdAt);
  if (order === 'newestUpdated') return Date.parse(task.updatedAt);
  if (order === 'newestInStage') return Date.parse(task.enteredStageAt);
  return task.position;
}

/** Counts have the same visibility and predicates as a task page, without loading task rows. */
export function taskCountQuery(db: Db, actor: Actor, filters: TaskFilters) {
  return db
    .select({ count: count() })
    .from(tasks)
    .where(and(visibleTasks(db, actor), ...taskFilterConditions(db, filters, undefined)));
}

/** How many of the board's tasks the actor sees in each stage, with the filters applied. */
export function boardTaskCountsQuery(db: Db, actor: Actor, boardId: string, filters: TaskFilters) {
  // Grouped by the id's bytes: ids are stored in one case (ULIDs), so byte groups are the same
  // groups, and hashing each row through the rr_ci ICU collation doubled the time at 60000 tasks.
  const stageIdBytes = sql<string>`${tasks.stageId} collate "C"`;
  return db
    .select({ stageId: stageIdBytes, count: count() })
    .from(tasks)
    .where(
      and(visibleTasksOfBoard(db, actor, boardId), ...taskFilterConditions(db, filters, boardId)),
    )
    .groupBy(stageIdBytes);
}
