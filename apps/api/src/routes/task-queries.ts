import { foldedLike as like } from '@rr/db';
// The task queries behind `GET /tasks` and `GET /boards/:id/task-counts`: a page of tasks in
// either order, and a board's count per column, both narrowed by the board's filters (the rules
// are in packages/shared/src/schemas/task-filters.ts). What the actor may see is decided by
// `visibleTasks` (packages/db/src/visibility.ts), which both apply. They are built here, not
// awaited, so the routes run them and board-paging.explain.test.ts checks their plans.
import {
  boardStages,
  companies,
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
  TaskListDirection,
  TaskListOrder,
  TaskResponse,
} from '@rr/shared';
import { usualTaskListDirection } from '@rr/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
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
import { alias, type PgSelect } from 'drizzle-orm/pg-core';
import {
  numericCursorKey,
  textCursorKey,
  type Cursor,
  type PageRequest,
} from '../http/pagination.js';
import { taskContentHas } from '../search/task-content.js';
import {
  rankedStages,
  rankOfStage,
  stageOfCursor,
  stageSortKey,
  type RankedStages,
} from './task-stage-order.js';

// Both conditions below are `IN (subquery)` on purpose: PostgreSQL can then start from the small side
// (a board's few stages, a person's assignments) and read only the tasks they lead to. A
// `NOT IN` or an `EXISTS` made it read every task of the board, or of the company, and check each
// one (board-paging.explain.test.ts).

/**
 * Tasks in the stages of this kind: done (delivered, aborted) or open (every other). Given the
 * board, only its stages, so PostgreSQL reads just the tasks of those few stages.
 */
function inStagesOfKind(db: Db, kind: StageKind, boardId: string | undefined): SQL {
  return inArray(tasks.stageId, stageIdsOfKind(db, kind, boardId));
}

/**
 * Tasks that entered a done stage on `day` (`YYYY-MM-DD`) in their company's time zone: the day
 * runs from its midnight there to the next one, so a delivery at 23h30 in São Paulo stays on that
 * day even though it is the next one in UTC. A task's `entered_stage_at` stays put while it waits
 * in its done stage, so it is when the task was delivered (board/doneColumns.ts says the same).
 */
function deliveredOnDay(db: Db, day: string, boardId: string | undefined): SQL {
  const companyTimeZone = db
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, tasks.companyId));
  const dayStarts = sql`(${day}::date)::timestamp at time zone (${companyTimeZone})`;
  const nextDayStarts = sql`(${day}::date + 1)::timestamp at time zone (${companyTimeZone})`;
  return and(
    inStagesOfKind(db, 'done', boardId),
    gte(tasks.enteredStageAt, dayStarts),
    lt(tasks.enteredStageAt, nextDayStarts),
  )!;
}

/**
 * `stageKind` and `deliveredOn` together keep a task of either: Ajustar horas lists the open tasks
 * and, when asked, those delivered on the day being adjusted. Either alone keeps only its own.
 */
function stageConditions(
  db: Db,
  filters: TaskFilters,
  boardId: string | undefined,
): SQL | undefined {
  const ofKind =
    filters.stageKind === undefined ? undefined : inStagesOfKind(db, filters.stageKind, boardId);
  const delivered =
    filters.deliveredOn === undefined
      ? undefined
      : deliveredOnDay(db, filters.deliveredOn, boardId);
  if (ofKind !== undefined && delivered !== undefined) return or(ofKind, delivered);
  return ofKind ?? delivered;
}

/** The ids of the stages of this kind, of one board or of every board, as a subquery. */
function stageIdsOfKind(db: Db, kind: StageKind, boardId: string | undefined) {
  const isDone = eq(boardStages.timeBehaviour, 'done');
  return db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(
      and(
        kind === 'done' ? isDone : not(isDone),
        boardId === undefined ? undefined : eq(boardStages.boardId, boardId),
      ),
    );
}

/** A second name for `tasks`, for the subqueries below that read tasks inside a query on tasks. */
const personTask = alias(tasks, 'person_task');

/**
 * Of the tasks `taskIds` selects (a person's: assigned, followed), those in stages of `kind`, or all
 * of them without a kind. Eu asks for a person's open tasks, a handful among years of delivered
 * ones after the Runrun.it import (owner, 2026-12-09): the stage is read from an index,
 * `tasks_id_stage_idx` (the stage beside the id), or `tasks_stage_entered_idx` when the company has
 * fewer open tasks than the person has tasks, so the delivered ones are told apart there and never
 * read from the table (0.7 s for 5 open tasks before; routes/eu-lists.explain.regression.test.ts).
 */
function ofStageKind(db: Db, taskIds: SQL, kind: StageKind | undefined): SQL {
  if (kind === undefined) return taskIds;
  return sql`${db
    .select({ id: personTask.id })
    .from(personTask)
    .where(
      and(
        inArray(personTask.id, taskIds),
        inArray(personTask.stageId, stageIdsOfKind(db, kind, undefined)),
      ),
    )}`;
}

/**
 * Tasks this person follows (through `task_followers_user_task_idx`), of `kind` when given. Like
 * `assignedToAnyOf`, the ids come as an array, so the person's tasks are looked up by primary key.
 */
function followedBy(db: Db, userId: string, kind: StageKind | undefined): SQL {
  const followedTaskIds = db
    .select({ taskId: taskFollowers.taskId })
    .from(taskFollowers)
    .where(eq(taskFollowers.userId, userId));
  return sql`${tasks.id} = any(array(${ofStageKind(db, sql`${followedTaskIds}`, kind)}))`;
}

/**
 * Tasks with any of these people among their assignees, of `kind` when given. The ids come as an
 * array (`id = any(array(...))`), which PostgreSQL looks up in the primary key one by one: as
 * `id IN (subquery)` it hash-joined against every task of the company instead, hashing each id
 * through the rr_ci collation, 440 ms against 29 ms for Eu's list of a person with 1,500 tasks in a
 * company of 80,000 (docs/reports/2026-12-03-scale-simulation.md).
 */
function assignedToAnyOf(db: Db, userIds: readonly string[], kind?: StageKind): SQL {
  const assignedTaskIds = db
    .select({ taskId: taskAssignees.taskId })
    .from(taskAssignees)
    .where(inArray(taskAssignees.userId, [...userIds]));
  return sql`${tasks.id} = any(array(${ofStageKind(db, sql`${assignedTaskIds}`, kind)}))`;
}

/**
 * Tasks this person created, of `kind` when given: then found in `tasks_created_by_stage_idx`,
 * which holds each creator's tasks with their stage, so only the ones of that kind are read
 * (Eu › Que criei, after years of imported tasks).
 */
function createdByPerson(db: Db, userId: string, kind: StageKind | undefined): SQL {
  if (kind === undefined) return eq(tasks.createdBy, userId);
  const createdTaskIds = db
    .select({ id: personTask.id })
    .from(personTask)
    .where(
      and(
        eq(personTask.createdBy, userId),
        inArray(personTask.stageId, stageIdsOfKind(db, kind, undefined)),
      ),
    );
  return sql`${tasks.id} = any(array(${createdTaskIds}))`;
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
 * Every word in the task's number, title, description or comments, whatever the case and accents:
 * "analise" finds "Análise". The words may be in different places.
 *
 * The longest word first: PostgreSQL tests them in this order, and a short one ("na") is in almost
 * every text and in no index, so it is read only for the tasks the longer ones left.
 */
function matchingSearch(words: readonly string[]): (SQL | undefined)[] {
  const longestFirst = [...words].sort((one, other) => other.length - one.length);
  return longestFirst.map((word) => {
    const pattern = containing(word);
    return or(
      like(tasks.title, pattern),
      like(sql`CAST(${tasks.number} AS TEXT)`, pattern),
      taskContentHas(word),
    );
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
  // Eu's sub-tabs ask for one person's tasks of a stage kind: the kind is also checked among that
  // person's task ids, in the indexes, so their delivered history is not read (migration 0010).
  // With `deliveredOn` some delivered tasks belong in the list too, so their ids are all kept here
  // and `stageConditions` picks among them.
  const kind = filters.deliveredOn === undefined ? filters.stageKind : undefined;
  if (filters.createdBy !== undefined) {
    conditions.push(createdByPerson(db, filters.createdBy, kind));
  }
  if (filters.boardIds !== undefined) conditions.push(inArray(tasks.boardId, filters.boardIds));
  if (filters.stageIds !== undefined) conditions.push(inArray(tasks.stageId, filters.stageIds));
  if (filters.followerIds !== undefined) {
    const followedTaskIds = db
      .select({ taskId: taskFollowers.taskId })
      .from(taskFollowers)
      .where(inArray(taskFollowers.userId, filters.followerIds));
    conditions.push(inArray(tasks.id, followedTaskIds));
  }
  // Only when a stage filter is set: the filter choices tell "no filter" by an empty list
  // (task-filter-options.ts, isEveryTask), and an undefined entry made them read every task.
  const stage = stageConditions(db, filters, boardId);
  if (stage !== undefined) conditions.push(stage);
  if (filters.assignedTo !== undefined) {
    conditions.push(assignedToAnyOf(db, [filters.assignedTo], kind));
  }
  if (filters.followedBy !== undefined) {
    conditions.push(followedBy(db, filters.followedBy, kind));
  }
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
  /** Which way the order runs; its usual way when not given (`usualTaskListDirection`). */
  direction?: TaskListDirection | undefined;
  filters: TaskFilters;
};

/** One page of the tasks the actor sees (and one row more, to tell whether a page follows). */
export function taskPageQuery(db: Db, actor: Actor, page: TaskPageRequest) {
  const query = db.select(getTableColumns(tasks)).from(tasks).$dynamic();
  return pageOfTasks(query, taskPageShape(db, actor, page), page.limit);
}

/**
 * The columns of `tasks` a board card needs (`taskCardResponse`): every one but the description,
 * which is kilobytes of HTML on a busy board and which no card shows.
 */
function taskCardColumns() {
  const { description: _description, ...cardColumns } = getTableColumns(tasks);
  return cardColumns;
}

export type TaskCardRow = Omit<typeof tasks.$inferSelect, 'description'>;

/** `taskPageQuery` for the board's cards (`GET /tasks/cards`): the same page, without descriptions. */
export function taskCardPageQuery(db: Db, actor: Actor, page: TaskPageRequest) {
  const query = db.select(taskCardColumns()).from(tasks).$dynamic();
  return pageOfTasks(query, taskPageShape(db, actor, page), page.limit);
}

/**
 * The columns of `tasks` an Eu list row needs (`taskListRowResponse`), and the column its order
 * sorts by when it is not one of them (for the next page's cursor). Owner, 2026-12-09: a list
 * selects only what it shows, never a description.
 */
function taskRowColumns(order: TaskListOrder) {
  const shown = {
    id: tasks.id,
    number: tasks.number,
    title: tasks.title,
    boardId: tasks.boardId,
    stageId: tasks.stageId,
    projectId: tasks.projectId,
    typeId: tasks.typeId,
    enteredStageAt: tasks.enteredStageAt,
    desiredDueAt: tasks.desiredDueAt,
    isUrgent: tasks.isUrgent,
    isClosed: tasks.isClosed,
    estimateMinutes: tasks.estimateMinutes,
    isOngoing: tasks.isOngoing,
  };
  if (order === 'newestCreated') return { ...shown, sortedAt: tasks.createdAt };
  if (order === 'newestUpdated') return { ...shown, sortedAt: tasks.updatedAt };
  if (order === 'position') return { ...shown, position: tasks.position };
  return shown;
}

export type TaskListRow = {
  id: string;
  number: number;
  title: string;
  boardId: string;
  stageId: string;
  projectId: string | null;
  typeId: string | null;
  enteredStageAt: Date;
  desiredDueAt: Date | null;
  isUrgent: boolean;
  isClosed: boolean;
  estimateMinutes: number | null;
  isOngoing: boolean;
  /** The order's date when the row does not show it (newest created or changed). */
  sortedAt?: Date;
  /** The stage order's key, for a list in board order. */
  position?: string;
};

/** `taskPageQuery` for Eu's lists (`GET /tasks/rows`): the same page, with only a row's columns. */
export async function taskRowPageQuery(
  db: Db,
  actor: Actor,
  page: TaskPageRequest,
): Promise<TaskListRow[]> {
  const query = db.select(taskRowColumns(page.order)).from(tasks).$dynamic();
  return pageOfTasks(query, taskPageShape(db, actor, page), page.limit);
}

/** `taskPageSortKey` for a list row: the same cursor a card of the same task gives. */
export function taskRowSortKey(row: TaskListRow, order: TaskListOrder): string | number {
  if (order === 'number') return row.number;
  if (order === 'due')
    return row.desiredDueAt === null ? NO_DUE_DATE_KEY : row.desiredDueAt.getTime();
  if (order === 'newestInStage') return row.enteredStageAt.getTime();
  if (order === 'newestCreated' || order === 'newestUpdated') return row.sortedAt!.getTime();
  if (order === 'stage') return stageSortKey(row.stageId, row.desiredDueAt?.getTime() ?? null);
  return row.position!;
}

/**
 * Which tasks a page holds and in what order, whichever columns are read. In stage order the
 * tasks are joined to the ranking of their stages (`stageRanks`, task-stage-order.ts).
 */
type TaskPageShape = { where: SQL | undefined; orderBy: SQL[]; stageRanks: RankedStages | null };

function taskPageShape(db: Db, actor: Actor, page: TaskPageRequest): TaskPageShape {
  const { orderBy, afterCursor, stageRanks } =
    page.order === 'stage'
      ? stageOrdering(db, actor, page.cursor)
      : {
          ...taskPageOrdering(
            page.order,
            page.direction ?? usualTaskListDirection(page.order),
            page.cursor,
          ),
          stageRanks: null,
        };
  const where = and(
    visibleTasks(db, actor),
    page.boardId === undefined ? undefined : eq(tasks.boardId, page.boardId),
    page.stageId === undefined ? undefined : eq(tasks.stageId, page.stageId),
    ...taskFilterConditions(db, page.filters, page.boardId),
    afterCursor,
  );
  return { where, orderBy, stageRanks };
}

/** A page of `query` (rows of `tasks`) in the shape's order, and one row more. */
function pageOfTasks<Query extends PgSelect>(query: Query, shape: TaskPageShape, limit: number) {
  if (shape.stageRanks !== null) {
    query.innerJoin(shape.stageRanks, eq(shape.stageRanks.stageId, tasks.stageId));
  }
  return query
    .where(shape.where)
    .orderBy(...shape.orderBy)
    .limit(limit + 1);
}

/**
 * Grouped by stage (`order=stage`), the groups in the order of task-stage-order.ts, then the
 * soonest due date first inside a stage, undated last; the id breaks ties. One way only: the
 * groups always follow the boards. The cursor carries the last task's stage, so the next page
 * starts after that stage's rank as it stands then.
 */
function stageOrdering(
  db: Db,
  actor: Actor,
  cursor: Cursor | null,
): { orderBy: SQL[]; afterCursor: SQL | undefined; stageRanks: RankedStages } {
  const stageRanks = rankedStages(db, actor, 'stage_ranks');
  const orderBy = [
    asc(sql`${stageRanks.stageRank}`),
    asc(sql`${tasks.desiredDueAt} is null`),
    asc(tasks.desiredDueAt),
    asc(tasks.id),
  ];
  if (cursor === null) return { orderBy, afterCursor: undefined, stageRanks };
  const { stageId, desiredDueAt } = stageOfCursor(cursor);
  const dueCursor = { key: desiredDueAt ?? NO_DUE_DATE_KEY, id: cursor.id };
  const afterCursor = or(
    sql`${stageRanks.stageRank} > ${rankOfStage(db, actor, stageId)}`,
    and(eq(tasks.stageId, stageId), afterDueCursor(dueCursor, 'asc')),
  );
  return { orderBy, afterCursor, stageRanks };
}

const NO_DUE_DATE_KEY = Date.parse('9999-12-31T00:00:00Z');

/** What a page's cursor is made of: a full task and a card both carry it. */
type TaskSortFields = Pick<
  TaskResponse,
  'number' | 'desiredDueAt' | 'createdAt' | 'updatedAt' | 'enteredStageAt' | 'position' | 'stageId'
>;

/**
 * How a page of tasks is sorted, and the condition "after the cursor" that picks the next page.
 * Every order ends with the id, in the same direction, so pages never repeat or skip a task.
 */
function taskPageOrdering(
  order: TaskListOrder,
  direction: TaskListDirection,
  cursor: Cursor | null,
): { orderBy: SQL[]; afterCursor: SQL | undefined } {
  const sortBy = direction === 'asc' ? asc : desc;
  if (order === 'due') {
    return {
      orderBy: [
        asc(sql`${tasks.desiredDueAt} is null`),
        sortBy(tasks.desiredDueAt),
        sortBy(tasks.id),
      ],
      afterCursor: afterDueCursor(cursor, direction),
    };
  }
  if (order === 'number') {
    const after =
      cursor === null ? undefined : beyond(direction)(tasks.number, numericCursorKey(cursor));
    return { orderBy: [sortBy(tasks.number)], afterCursor: after };
  }
  const dateColumn = dateColumnForOrder(order);
  if (dateColumn) {
    const at = cursor === null ? null : new Date(numericCursorKey(cursor));
    return {
      orderBy: [sortBy(dateColumn), sortBy(tasks.id)],
      afterCursor: at === null ? undefined : pastKey(dateColumn, at, cursor!.id, direction),
    };
  }
  return {
    orderBy: [sortBy(tasks.position), sortBy(tasks.id)],
    afterCursor:
      cursor === null
        ? undefined
        : pastKey(tasks.position, textCursorKey(cursor), cursor.id, direction),
  };
}

/** `>` for an ascending order, `<` for a descending one. */
function beyond(direction: TaskListDirection) {
  return direction === 'asc' ? gt : lt;
}

/** The rows past (`key`, `id`) in `direction`, for a list sorted by `column` and then by id. */
function pastKey(
  column: AnyColumn,
  key: unknown,
  id: string,
  direction: TaskListDirection,
): SQL | undefined {
  const past = beyond(direction);
  return or(past(column, key), and(eq(column, key), past(tasks.id, id)));
}

function dateColumnForOrder(order: TaskListOrder) {
  if (order === 'newestInStage') return tasks.enteredStageAt;
  if (order === 'newestCreated') return tasks.createdAt;
  if (order === 'newestUpdated') return tasks.updatedAt;
  return null;
}

/** Due dates in `direction` with undated tasks last either way; the id breaks ties. */
function afterDueCursor(cursor: Cursor | null, direction: TaskListDirection): SQL | undefined {
  if (cursor === null) return undefined;
  const key = numericCursorKey(cursor);
  if (key === NO_DUE_DATE_KEY) {
    return and(isNull(tasks.desiredDueAt), beyond(direction)(tasks.id, cursor.id));
  }
  return or(
    pastKey(tasks.desiredDueAt, new Date(key), cursor.id, direction),
    isNull(tasks.desiredDueAt),
  );
}

export function taskPageSortKey(task: TaskSortFields, order: TaskListOrder): string | number {
  if (order === 'number') return task.number;
  if (order === 'due')
    return task.desiredDueAt === null ? NO_DUE_DATE_KEY : Date.parse(task.desiredDueAt);
  if (order === 'newestCreated') return Date.parse(task.createdAt);
  if (order === 'newestUpdated') return Date.parse(task.updatedAt);
  if (order === 'newestInStage') return Date.parse(task.enteredStageAt);
  if (order === 'stage') {
    return stageSortKey(
      task.stageId,
      task.desiredDueAt === null ? null : Date.parse(task.desiredDueAt),
    );
  }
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
