// The task table behind Empresa › Tarefas (`GET /tasks/table`) and a project's Tarefas
// (`GET /projects/:id/tasks`, the same table kept to one project): the tasks the person can see,
// open / delivered / all, main tasks / subtasks, searched by title (or by number, when only digits
// are typed), sorted by any column and cut into numbered pages.
//
// A company holds tens of thousands of tasks (58,554 in Runrun.it), so everything happens in
// PostgreSQL and only one page of rows comes back, in two steps: the page's ids, sorted with only the
// joins the sort and filter need (most read `tasks_company_lists_idx` alone), then what the page
// shows, for its rows alone. The visibility condition reads `tasks` itself (visibleTasks),
// titles are searched through stored tsvector/trigram indexes, and Atividade reads only the
// last days' time (`time_entries_worked_on_idx`).
import {
  boardStages,
  clients,
  projects,
  tags,
  taskAssignees,
  tasks,
  taskTags,
  timeEntries,
  users,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  type Actor,
  type TaskTableFilter,
  type TaskTablePage,
  type TaskTableRow,
  type TaskTableSortKey,
  type SubtaskFilter,
  type TaskFilters,
} from '@rr/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { fullTextCondition } from '../search/full-text-condition.js';
import { alias } from 'drizzle-orm/pg-core';
import { activityDays, secondsPerDay } from '../projects/days.js';
import { hasEveryWord } from '../search/name-search.js';
import { taskFilterConditions } from '../routes/task-queries.js';

/** What one read of the table asks for. `projectId` keeps one project's tasks. */
export type TaskTableRequest = {
  taskFilters?: TaskFilters;
  projectId?: string;
  filter: TaskTableFilter;
  subtasks: SubtaskFilter;
  search?: string;
  sort: TaskTableSortKey;
  direction: 'asc' | 'desc';
  page: number;
  pageSize: number;
  numbers?: readonly number[];
};

const mainTasks = alias(tasks, 'main_task');

/** All the time worked on the outer query's task, summed from `time_entries_task_duration_idx`. */
const workedOnTask = sql`coalesce((select sum(${timeEntries.durationSeconds})
  from ${timeEntries}
  where ${timeEntries.taskId} = ${tasks.id}), 0)`;

/**
 * Each task's seconds from `fromDay` on, as a subquery (only those days' time is read). Its task
 * id is in the "C" collation, see `activityOfTask`.
 */
function activityPerTask(db: Db, fromDay: string) {
  const taskId = sql<string>`${timeEntries.taskId} collate "C"`;
  return db
    .select({
      taskId: taskId.as('activity_task_id'),
      seconds: sql<number>`cast(sum(${timeEntries.durationSeconds}) as bigint)`.as(
        'activity_seconds',
      ),
    })
    .from(timeEntries)
    .where(gte(timeEntries.workedOn, fromDay))
    .groupBy(taskId)
    .as('activity');
}

type Activity = ReturnType<typeof activityPerTask>;

/**
 * The join of each task to its activity, for the sort by Atividade, which reads every matching
 * task. Through the "C" collation: ids are upper-case ULIDs, and the time entries' task ids the
 * very bytes of `tasks.id`, so it matches the same rows as rr_ci, without hashing every id through
 * ICU: 115 ms against 330 ms for the first page of 80,000 tasks
 * (docs/reports/2026-12-03-scale-simulation.md, F).
 */
function activityOfTask(activity: Activity): SQL {
  return sql`${activity.taskId} = ${tasks.id} collate "C"`;
}

function filterOf(filter: TaskTableFilter): SQL | undefined {
  if (filter === 'open') return ne(boardStages.timeBehaviour, 'done');
  if (filter === 'delivered') return eq(boardStages.timeBehaviour, 'done');
  return undefined;
}

/** Subtarefas: a subtask is a follow-up of a chain, a task with a main task (spec §22). */
function subtasksOf(subtasks: SubtaskFilter): SQL | undefined {
  if (subtasks === 'main') return isNull(tasks.mainTaskId);
  if (subtasks === 'sub') return isNotNull(tasks.mainTaskId);
  return undefined;
}

/**
 * Every typed word in the title. Portuguese/simple vectors preserve words and stopwords;
 * folded substring matching also supports partial words and one-letter searches.
 */
function titleHasWords(words: string[]): SQL | undefined {
  if (words.length === 0) return undefined;
  if (words.some((word) => [...word].length < 2)) {
    return hasEveryWord(words, tasks.title);
  }
  return fullTextCondition('title', words);
}

function searchOf(search: string | undefined): SQL | undefined {
  const text = (search ?? '').trim();
  const words = text.split(/\s+/).filter((word) => word !== '');
  if (/^#?\d+$/.test(text)) {
    return or(eq(tasks.number, Number(text.replace('#', ''))), titleHasWords(words));
  }
  return titleHasWords(words);
}

function sortColumn(key: TaskTableSortKey, activity: Activity): SQL {
  switch (key) {
    case 'number':
      return sql`${tasks.number}`;
    case 'title':
      return sql`${tasks.title}`;
    case 'mainTask':
      return sql`${mainTasks.number}`;
    case 'isUrgent':
      return sql`${tasks.isUrgent}`;
    case 'activity':
      return sql`coalesce(${activity.seconds}, 0)`;
    case 'stage':
      return sql`${boardStages.name}`;
    case 'progress':
      // Worked minutes per estimated minute; no estimate sorts as nothing (last when descending).
      return sql`${workedOnTask} / 60.0 / ${tasks.estimateMinutes}`;
    case 'project':
      return sql`${projects.name}`;
    case 'client':
      return sql`${clients.name}`;
  }
}

type Person = TaskTableRow['assignees'][number];
type Tag = TaskTableRow['tags'][number];

function groupBy<Row, Value>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
  valueOf: (row: Row) => Value,
): Map<string, Value[]> {
  const groups = new Map<string, Value[]>();
  for (const row of rows) {
    const list = groups.get(keyOf(row)) ?? [];
    list.push(valueOf(row));
    groups.set(keyOf(row), list);
  }
  return groups;
}

/** The people, tags, daily seconds and all the time worked of one page's tasks. */
async function pageExtras(db: Db, taskIds: string[], fromDay: string) {
  if (taskIds.length === 0) {
    return {
      people: new Map<string, Person[]>(),
      tagsOf: new Map<string, Tag[]>(),
      daily: new Map<string, { workedOn: string; seconds: number }[]>(),
      worked: new Map<string, number>(),
    };
  }
  const [assigneeRows, tagRows, dailyRows, workedRows] = await Promise.all([
    db
      .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
      .from(taskAssignees)
      .innerJoin(users, eq(users.id, taskAssignees.userId))
      .where(inArray(taskAssignees.taskId, taskIds))
      .orderBy(asc(taskAssignees.position)),
    db
      .select({ taskId: taskTags.taskId, id: tags.id, name: tags.name, color: tags.color })
      .from(taskTags)
      .innerJoin(tags, eq(tags.id, taskTags.tagId))
      .where(inArray(taskTags.taskId, taskIds))
      .orderBy(asc(tags.name)),
    db
      .select({
        taskId: timeEntries.taskId,
        workedOn: timeEntries.workedOn,
        seconds: sql<number>`cast(sum(${timeEntries.durationSeconds}) as bigint)`.mapWith(Number),
      })
      .from(timeEntries)
      .where(and(inArray(timeEntries.taskId, taskIds), gte(timeEntries.workedOn, fromDay)))
      .groupBy(timeEntries.taskId, timeEntries.workedOn),
    db
      .select({
        taskId: timeEntries.taskId,
        seconds: sql<number>`cast(sum(${timeEntries.durationSeconds}) as bigint)`.mapWith(Number),
      })
      .from(timeEntries)
      .where(inArray(timeEntries.taskId, taskIds))
      .groupBy(timeEntries.taskId),
  ]);
  return {
    people: groupBy(
      assigneeRows,
      (row) => row.taskId,
      ({ id, name }) => ({ id, name }),
    ),
    tagsOf: groupBy(
      tagRows,
      (row) => row.taskId,
      ({ id, name, color }) => ({ id, name, color }),
    ),
    daily: groupBy(
      dailyRows,
      (row) => row.taskId,
      ({ workedOn, seconds }) => ({ workedOn, seconds }),
    ),
    worked: new Map(workedRows.map((row) => [row.taskId, row.seconds])),
  };
}

/** Whether the filter or the sort reads the task's column (its stage). */
function readsStage(request: TaskTableRequest): boolean {
  return request.filter !== 'all' || request.sort === 'stage';
}

/**
 * The ids of one page, in order. Only the joins the sort and filter read are made: each is a
 * lookup for every task of the company, while the columns the page shows are read for its 30
 * rows alone (`pageRows`).
 */
async function pageTaskIds(
  db: Db,
  request: TaskTableRequest,
  where: SQL | undefined,
  activity: Activity,
): Promise<string[]> {
  let query = db.select({ id: tasks.id }).from(tasks).$dynamic();
  if (readsStage(request)) query = query.innerJoin(boardStages, eq(boardStages.id, tasks.stageId));
  if (request.sort === 'mainTask')
    query = query.leftJoin(mainTasks, eq(mainTasks.id, tasks.mainTaskId));
  if (request.sort === 'project' || request.sort === 'client') {
    query = query.leftJoin(projects, eq(projects.id, tasks.projectId));
  }
  if (request.sort === 'client') query = query.leftJoin(clients, eq(clients.id, projects.clientId));
  if (request.sort === 'activity') query = query.leftJoin(activity, activityOfTask(activity));
  const direction = request.direction === 'asc' ? asc : desc;
  const rows = await query
    .where(where)
    .orderBy(
      sql`${direction(sortColumn(request.sort, activity))} ${sql.raw(request.direction === 'asc' ? 'NULLS FIRST' : 'NULLS LAST')}`,
      desc(tasks.number),
    )
    .limit(request.pageSize)
    .offset((request.page - 1) * request.pageSize);
  return rows.map((row) => row.id);
}

async function countTasks(db: Db, request: TaskTableRequest, where: SQL | undefined) {
  let query = db.select({ total: count() }).from(tasks).$dynamic();
  if (readsStage(request)) query = query.innerJoin(boardStages, eq(boardStages.id, tasks.stageId));
  const [counted] = await query.where(where);
  return counted?.total ?? 0;
}

/** The shown columns of the page's tasks, in the page's order. */
async function pageRows(db: Db, taskIds: string[]) {
  if (taskIds.length === 0) return [];
  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      mainTaskNumber: mainTasks.number,
      mainTaskTitle: mainTasks.title,
      isUrgent: tasks.isUrgent,
      estimateMinutes: tasks.estimateMinutes,
      isOngoing: tasks.isOngoing,
      stageName: boardStages.name,
      isDelivered: sql<boolean>`${boardStages.timeBehaviour} = 'done'`.mapWith(Boolean),
      projectId: projects.id,
      projectName: projects.name,
      clientId: clients.id,
      clientName: clients.name,
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(mainTasks, eq(mainTasks.id, tasks.mainTaskId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(clients, eq(clients.id, projects.clientId))
    .where(inArray(tasks.id, taskIds));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return taskIds.flatMap((id) => byId.get(id) ?? []);
}

/** The same screen constraints apply to table results and their filter options. */
export function taskTableScopeConditions(
  request: Pick<TaskTableRequest, 'projectId' | 'subtasks' | 'search'>,
) {
  return [
    request.projectId === undefined ? undefined : eq(tasks.projectId, request.projectId),
    subtasksOf(request.subtasks),
    searchOf(request.search),
  ];
}

function matchingTasks(db: Db, actor: Actor, request: TaskTableRequest) {
  return and(
    visibleTasks(db, actor),
    filterOf(request.filter),
    ...taskTableScopeConditions(request),
    ...taskFilterConditions(db, request.taskFilters ?? {}, undefined),
    request.numbers ? inArray(tasks.number, [...request.numbers]) : undefined,
  );
}

/** Snapshot the ordered, authorised IDs once; export row data is then read in bounded batches. */
export async function taskTableExportIds(
  db: Db,
  actor: Actor,
  request: TaskTableRequest,
  timezone: string,
  now: Date,
) {
  const activity = activityPerTask(db, activityDays(now, timezone)[0]!);
  return pageTaskIds(db, request, matchingTasks(db, actor, request), activity);
}

/** One page of the tasks the actor can see. The caller checks a project's visibility first. */
export async function taskTable(
  db: Db,
  actor: Actor,
  request: TaskTableRequest,
  timeZone: string,
  now: Date,
): Promise<TaskTablePage> {
  const days = activityDays(now, timeZone);
  const activity = activityPerTask(db, days[0]!);
  const where = matchingTasks(db, actor, request);

  const [taskIds, total] = await Promise.all([
    pageTaskIds(db, request, where, activity),
    countTasks(db, request, where),
  ]);
  const items = await taskTableRows(db, taskIds, days);
  return { items, total, page: request.page, pageSize: request.pageSize };
}

/** Shared table/export projection: these are the same values shown on the project page. */
export async function taskTableRows(
  db: Db,
  taskIds: string[],
  days: string[],
): Promise<TaskTableRow[]> {
  const [rows, extras] = await Promise.all([
    pageRows(db, taskIds),
    pageExtras(db, taskIds, days[0]!),
  ]);
  const items: TaskTableRow[] = rows.map((row) => {
    const daily = extras.daily.get(row.id) ?? [];
    return {
      number: row.number,
      title: row.title,
      mainTask:
        row.mainTaskNumber === null
          ? null
          : { number: row.mainTaskNumber, title: row.mainTaskTitle! },
      isUrgent: row.isUrgent,
      activitySeconds: daily.reduce((sum, day) => sum + day.seconds, 0),
      activityByDay: secondsPerDay(days, daily),
      workedSeconds: extras.worked.get(row.id) ?? 0,
      estimateMinutes: row.estimateMinutes,
      isOngoing: row.isOngoing,
      stageName: row.stageName,
      isDelivered: row.isDelivered,
      assignees: extras.people.get(row.id) ?? [],
      tags: extras.tagsOf.get(row.id) ?? [],
      project: row.projectId === null ? null : { id: row.projectId, name: row.projectName! },
      client: row.clientId === null ? null : { id: row.clientId, name: row.clientName! },
    };
  });
  return items;
}
