// The task table behind Empresa › Tarefas (`GET /tasks/table`) and a project's Tarefas
// (`GET /projects/:id/tasks`, the same table kept to one project): the tasks the person can see,
// open / delivered / all, main tasks / subtasks, searched by title (or by number, when only digits
// are typed), sorted by any column and cut into numbered pages.
//
// A company holds tens of thousands of tasks (58,554 in Runrun.it), so everything happens in
// PostgreSQL and only one page of rows comes back, in two steps: the page's ids, sorted with only the
// joins the sort and filter need, then what the page shows, for its rows alone. The ids, the count
// and the filters read `tasks_company_table_idx`, never the table's wide rows: by number (and by
// title, `tasks_company_title_idx`) a page walks the index in order and stops after the page; by
// Atividade the few tasks worked on in the last days come first, then the rest by number
// (`mostActivePageIds`). The visibility condition is `visibleTasksForScans`, titles are searched
// through stored tsvector/trigram indexes, and Atividade reads only the last days' time
// (`time_entries_worked_on_idx`). docs/reports/2026-12-10-tasks-list-load.md has the measurements.
// A page's rows also count the timers still running on its tasks (time/running-time.ts), and
// so do the sorts by Atividade and by progress.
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
  visibleTasksForScans,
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
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { fullTextCondition } from '../search/full-text-condition.js';
import { alias } from 'drizzle-orm/pg-core';
import { activityDays, secondsPerDay } from '../projects/days.js';
import {
  addDaySeconds,
  readRunningDays,
  runningTimePerTask,
  secondsById,
  secondsOfRow,
} from '../time/running-time.js';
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

/** The stopped time of the outer query's task, summed from `time_entries_task_duration_idx`. */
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

/** What the orders by time read: the last days' stopped time, and the running timers by task. */
type TimeOrder = {
  activity: Activity;
  /** Seconds of the running timers on the last days alone. */
  recentRunning: ReadonlyMap<string, number>;
  running: ReadonlyMap<string, number>;
};

async function readTimeOrder(
  db: Db,
  actor: Actor,
  request: TaskTableRequest,
  fromDay: string,
  now: Date,
): Promise<TimeOrder> {
  const ordersByTime = request.sort === 'activity' || request.sort === 'progress';
  const days = ordersByTime ? await readRunningDays(db, actor.companyId, now) : [];
  const recentDays = days.filter((day) => day.workedOn >= fromDay);
  return {
    activity: activityPerTask(db, fromDay),
    recentRunning: secondsById(recentDays, (day) => day.taskId),
    running: secondsById(days, (day) => day.taskId),
  };
}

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

function sortColumn(key: TaskTableSortKey, time: TimeOrder): SQL {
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
      return sql`coalesce(${time.activity.seconds}, 0) + ${secondsOfRow(tasks.id, time.recentRunning)}`;
    case 'stage':
      return sql`${boardStages.name}`;
    case 'progress':
      // Worked minutes per estimated minute; no estimate sorts as nothing (last when descending).
      // The time is added up only for the tasks with an estimate: for the others it would be
      // divided by nothing, and adding it up is a look at each task's time entries.
      return sql`case when ${tasks.estimateMinutes} is null then null
        else (${workedOnTask} + ${secondsOfRow(tasks.id, time.running)})
          / 60.0 / ${tasks.estimateMinutes} end`;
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
/** Not a timer still running: those count to now, in running-time.ts, as on the board. */
const isStoppedEntry = sql`not (${timeEntries.source} = 'timer' and ${timeEntries.endedAt} is null)`;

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
      .where(
        and(
          inArray(timeEntries.taskId, taskIds),
          gte(timeEntries.workedOn, fromDay),
          isStoppedEntry,
        ),
      )
      .groupBy(timeEntries.taskId, timeEntries.workedOn),
    db
      .select({
        taskId: timeEntries.taskId,
        seconds: sql<number>`cast(sum(${timeEntries.durationSeconds}) as bigint)`.mapWith(Number),
      })
      .from(timeEntries)
      .where(and(inArray(timeEntries.taskId, taskIds), isStoppedEntry))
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
 * The sort keys that are never null: the task's number, title and urgency, its stage's name, and
 * its activity (nothing worked counts as 0). They are sorted without saying where nulls go, which
 * changes nothing for them and lets PostgreSQL read them in order from an index
 * (`tasks_company_table_idx`, `tasks_company_title_idx`) and stop after the page, instead of
 * sorting every task.
 */
const NEVER_NULL: ReadonlySet<TaskTableSortKey> = new Set([
  'number',
  'title',
  'isUrgent',
  'stage',
  'activity',
]);

/**
 * The page's order: the sort column, then the newest task first among equals. With a search the
 * order always says where nulls go, as for a column that can be null: the index's order then no
 * longer fits, so PostgreSQL finds the few matching tasks through the title's own indexes and
 * sorts them, instead of walking the index in order and reading each task's title from the table
 * until a page of them matches (60,000 rows read for a search by number).
 */
function orderOf(request: TaskTableRequest, time: TimeOrder): SQL[] {
  const column = sortColumn(request.sort, time);
  const direction = request.direction === 'asc' ? asc : desc;
  const isSearch = (request.search ?? '').trim() !== '';
  if (NEVER_NULL.has(request.sort) && !isSearch) return [direction(column), desc(tasks.number)];
  const nulls = sql.raw(request.direction === 'asc' ? 'NULLS FIRST' : 'NULLS LAST');
  return [sql`${direction(column)} ${nulls}`, desc(tasks.number)];
}

/**
 * The ids of the tasks `where` matches, in the request's order, `limit` of them from `offset`. Only
 * the joins the sort and filter read are made: each is a lookup for every task of the company,
 * while the columns the page shows are read for its 30 rows alone (`pageRows`).
 */
async function sortedTaskIds(
  db: Db,
  request: TaskTableRequest,
  where: SQL | undefined,
  time: TimeOrder,
  { offset, limit }: { offset: number; limit: number },
): Promise<string[]> {
  let query = db.select({ id: tasks.id }).from(tasks).$dynamic();
  if (readsStage(request)) query = query.innerJoin(boardStages, eq(boardStages.id, tasks.stageId));
  if (request.sort === 'mainTask')
    query = query.leftJoin(mainTasks, eq(mainTasks.id, tasks.mainTaskId));
  if (request.sort === 'project' || request.sort === 'client') {
    query = query.leftJoin(projects, eq(projects.id, tasks.projectId));
  }
  if (request.sort === 'client') query = query.leftJoin(clients, eq(clients.id, projects.clientId));
  if (request.sort === 'activity')
    query = query.leftJoin(time.activity, activityOfTask(time.activity));
  const rows = await query
    .where(where)
    .orderBy(...orderOf(request, time))
    .limit(limit)
    .offset(offset);
  return rows.map((row) => row.id);
}

/** A task the last days' time moved off nothing: its seconds, more or less than 0. */
type ActiveTask = { id: string; number: number; seconds: number };

/**
 * The tasks `where` matches whose time over the last days adds up to more or less than nothing.
 * They are few (what the company worked on this week), so they are found from the time entries of
 * those days and joined to the tasks `where` matches, instead of joining every task to its
 * activity. One statement, so a search or a filter that matches a handful of tasks lets the
 * planner start from them; looking the 2,400 active ids up as a list of values cost 15 to 20 ms
 * more on every request (docs/reports/2026-12-10-tasks-list-load.md).
 */
async function activeTasks(
  db: Db,
  actor: Actor,
  request: TaskTableRequest,
  where: SQL | undefined,
  fromDay: string,
  recentRunning: ReadonlyMap<string, number>,
): Promise<ActiveTask[]> {
  const worked = db
    .select({
      taskId: sql<string>`${timeEntries.taskId}`.as('worked_task_id'),
      seconds: sql<number>`cast(sum(${timeEntries.durationSeconds}) as bigint)`.as(
        'worked_seconds',
      ),
    })
    .from(timeEntries)
    .where(and(eq(timeEntries.companyId, actor.companyId), gte(timeEntries.workedOn, fromDay)))
    .groupBy(timeEntries.taskId)
    .having(sql`sum(${timeEntries.durationSeconds}) <> 0`)
    .as('worked');
  let query = db
    .select({ id: tasks.id, number: tasks.number, seconds: worked.seconds })
    .from(worked)
    .innerJoin(tasks, sql`${tasks.id} = ${worked.taskId}`)
    .$dynamic();
  if (readsStage(request)) query = query.innerJoin(boardStages, eq(boardStages.id, tasks.stageId));
  const matching = await query.where(where);
  const stopped = matching.map((task) => ({ ...task, seconds: Number(task.seconds) }));
  return withRunningTime(db, request, where, stopped, recentRunning);
}

/** `stopped` with the last days' running timers of the tasks `where` matches added in. */
async function withRunningTime(
  db: Db,
  request: TaskTableRequest,
  where: SQL | undefined,
  stopped: ActiveTask[],
  recentRunning: ReadonlyMap<string, number>,
): Promise<ActiveTask[]> {
  if (recentRunning.size === 0) return stopped;
  let query = db.select({ id: tasks.id, number: tasks.number }).from(tasks).$dynamic();
  if (readsStage(request)) query = query.innerJoin(boardStages, eq(boardStages.id, tasks.stageId));
  const withTimer = await query.where(and(where, inArray(tasks.id, [...recentRunning.keys()])));
  const byId = new Map(stopped.map((task) => [task.id, task]));
  for (const task of withTimer) {
    const stoppedSeconds = byId.get(task.id)?.seconds ?? 0;
    byId.set(task.id, { ...task, seconds: stoppedSeconds + recentRunning.get(task.id)! });
  }
  return [...byId.values()].filter((task) => task.seconds !== 0);
}

/**
 * One page by Atividade, without sorting every task. Most tasks have no time over the last days
 * (0 seconds), and among equals the newest comes first, so the order is: the tasks with time,
 * most first; then every other task, newest first, read in order from `tasks_company_table_idx`;
 * then the tasks whose corrections bring their time below nothing. Ascending is the other way
 * round, the tasks in the middle still newest first. The same order as sorting every task by its
 * seconds, then by number (task-table-answers.regression.test.ts).
 */
async function mostActivePageIds(
  db: Db,
  request: TaskTableRequest,
  where: SQL | undefined,
  time: TimeOrder,
  { active, total }: { active: ActiveTask[]; total: number },
): Promise<string[]> {
  const isDescending = request.direction === 'desc';
  const sign = isDescending ? -1 : 1;
  active.sort((a, b) => sign * (a.seconds - b.seconds) || b.number - a.number);
  const first = active.filter((task) => (isDescending ? task.seconds > 0 : task.seconds < 0));
  const last = active.filter((task) => (isDescending ? task.seconds < 0 : task.seconds > 0));
  const middleCount = total - active.length;

  const from = (request.page - 1) * request.pageSize;
  const to = from + request.pageSize;
  const ids = first.slice(from, to).map((task) => task.id);
  const middleFrom = Math.max(0, from - first.length);
  const middleTo = Math.min(middleCount, to - first.length);
  if (middleTo > middleFrom) {
    const notActive = notInArray(
      tasks.id,
      active.map((task) => task.id),
    );
    const byNumber: TaskTableRequest = { ...request, sort: 'number', direction: 'desc' };
    ids.push(
      ...(await sortedTaskIds(db, byNumber, and(where, notActive), time, {
        offset: middleFrom,
        limit: middleTo - middleFrom,
      })),
    );
  }
  const lastFrom = Math.max(0, from - first.length - middleCount);
  const lastTo = to - first.length - middleCount;
  if (lastTo > 0) ids.push(...last.slice(lastFrom, lastTo).map((task) => task.id));
  return ids;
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

/**
 * The tasks of the request that the actor sees. The visibility rule is the form for queries that
 * look at many tasks one by one (`visibleTasksForScans`): the counts and most orders look at every
 * task of the company in `tasks_company_table_idx`.
 */
function matchingTasks(db: Db, actor: Actor, request: TaskTableRequest) {
  return and(
    visibleTasksForScans(db, actor),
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
  const time = await readTimeOrder(db, actor, request, activityDays(now, timezone)[0]!, now);
  return sortedTaskIds(db, request, matchingTasks(db, actor, request), time, {
    offset: (request.page - 1) * request.pageSize,
    limit: request.pageSize,
  });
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
  const time = await readTimeOrder(db, actor, request, days[0]!, now);
  const where = matchingTasks(db, actor, request);

  let taskIds: string[];
  let total: number;
  if (request.sort === 'activity') {
    let active: ActiveTask[];
    [active, total] = await Promise.all([
      activeTasks(db, actor, request, where, days[0]!, time.recentRunning),
      countTasks(db, request, where),
    ]);
    taskIds = await mostActivePageIds(db, request, where, time, { active, total });
  } else {
    [taskIds, total] = await Promise.all([
      sortedTaskIds(db, request, where, time, {
        offset: (request.page - 1) * request.pageSize,
        limit: request.pageSize,
      }),
      countTasks(db, request, where),
    ]);
  }
  const items = await taskTableRows(db, actor.companyId, taskIds, days, now);
  return { items, total, page: request.page, pageSize: request.pageSize };
}

/**
 * Shared table/export projection: these are the same values shown on the project page. Time is
 * the stopped entries' plus each running timer's, counted to `now` (running-time.ts).
 */
export async function taskTableRows(
  db: Db,
  companyId: string,
  taskIds: string[],
  days: string[],
  now: Date,
): Promise<TaskTableRow[]> {
  const [rows, extras, running] = await Promise.all([
    pageRows(db, taskIds),
    pageExtras(db, taskIds, days[0]!),
    runningTimePerTask(db, companyId, taskIds, now),
  ]);
  const items: TaskTableRow[] = rows.map((row) => {
    const runningDays = running.get(row.id) ?? [];
    const runningSeconds = runningDays.reduce((sum, day) => sum + day.seconds, 0);
    const recentRunning = runningDays.filter((day) => day.workedOn >= days[0]!);
    const daily = addDaySeconds(extras.daily.get(row.id) ?? [], recentRunning);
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
      workedSeconds: (extras.worked.get(row.id) ?? 0) + runningSeconds,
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
