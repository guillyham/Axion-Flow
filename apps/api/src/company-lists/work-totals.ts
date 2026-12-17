// What the project and client lists add up over the tasks the person can see: tasks by state, the
// estimates, the hours worked and left (Runrun.it's columns of those lists), and "Atividade", the
// hours of the last ACTIVITY_DAYS days. Each is one aggregate query grouped by project or client:
// nothing loads the tasks themselves. Hidden tasks are left out (visibility.ts), so a total never
// shows work the person cannot see.
import {
  boardStages,
  projects,
  taskAssignees,
  tasks,
  timeEntries,
  visibleTasks,
  type Db,
} from '@rr/db';
import type { Actor, WorkTotals } from '@rr/shared';
import { and, eq, gte, inArray, isNotNull, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import {
  addDaySeconds,
  readRunningDays,
  secondsById,
  secondsOfRow,
  type DaySeconds,
  type RunningDay,
} from '../time/running-time.js';

/** What a list groups by: a task's project, or its project's client. */
export type WorkGroup = 'project' | 'client';

function groupColumn(group: WorkGroup) {
  return group === 'project' ? tasks.projectId : projects.clientId;
}

/**
 * The per-task values a sum may need besides the task's own columns. Each costs a look into
 * another table for every task of the company, so a list sorted by one total asks only for what
 * that total needs (`neededFor`).
 */
export type WorkNeeds = { worked: boolean; assignee: boolean };

export const EVERY_NEED: WorkNeeds = { worked: true, assignee: true };

/**
 * The running timers on the tasks the actor sees, from `time/running-time.ts`: what the sums of
 * this file, which read stopped time, leave out. Read once for a list and given to each of them.
 */
export function readRunningWork(db: Db, actor: Actor, now: Date): Promise<RunningDay[]> {
  return readRunningDays(db, actor.companyId, now, visibleTasks(db, actor));
}

/** The running time by the project or client of its task. */
export function runningByGroup(running: readonly RunningDay[], group: WorkGroup) {
  return secondsById(running, (day) => (group === 'project' ? day.projectId : day.clientId));
}

/** The stopped time of the outer query's task, summed from `time_entries_task_duration_idx`. */
const workedOnTask = sql`coalesce((select sum(${timeEntries.durationSeconds})
  from ${timeEntries}
  where ${timeEntries.taskId} = ${tasks.id}), 0)`;

const hasAssignee = sql`exists (select 1 from ${taskAssignees} where ${taskAssignees.taskId} = ${tasks.id})`;

/**
 * One row per visible task with what the sums read. Its subqueries make PostgreSQL build this table
 * once instead of folding it into the sums, so each is evaluated once per task, not once per sum.
 */
function perTaskWork(
  db: Db,
  actor: Actor,
  group: WorkGroup,
  needs: WorkNeeds,
  running: readonly RunningDay[],
  onlyGroupIds: string[] | undefined,
) {
  const runningOnTask = secondsOfRow(
    tasks.id,
    secondsById(running, (day) => day.taskId),
  );
  const key = groupColumn(group);
  const base = db
    .select({
      groupId: sql<string>`${key}`.as('task_group_id'),
      isDone: sql<number>`${boardStages.timeBehaviour} = 'done'`.as('is_done'),
      isCounting: sql<number>`${boardStages.timeBehaviour} = 'counting'`.as('is_counting'),
      estimateMinutes: sql<number | null>`${tasks.estimateMinutes}`.as('task_estimate_minutes'),
      workedSeconds: (needs.worked ? sql`${workedOnTask} + ${runningOnTask}` : sql`0`).as(
        'task_worked_seconds',
      ),
      hasAssignee: (needs.assignee ? hasAssignee : sql`false`).as('has_assignee'),
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .$dynamic();
  // The client is the task's project's; a project list needs no join for it.
  const joined =
    group === 'client' ? base.innerJoin(projects, eq(projects.id, tasks.projectId)) : base;
  return joined
    .where(
      and(
        visibleTasks(db, actor),
        isNotNull(tasks.projectId),
        onlyGroupIds === undefined ? undefined : inArray(key, onlyGroupIds),
      ),
    )
    .as('per_task');
}

const asCount = (condition: SQL) =>
  sql<number>`cast(count(case when ${condition} then 1 end) as bigint)`;
const asSum = (value: SQL) => sql<number>`cast(coalesce(sum(${value}), 0) as bigint)`;

/**
 * The totals per project or client, as a subquery named `totals`. `onlyGroupIds` keeps the groups
 * of one page; `needs` leaves out what the caller does not read (those totals come back as 0).
 */
export function workTotalsBy(
  db: Db,
  actor: Actor,
  group: WorkGroup,
  running: readonly RunningDay[],
  { needs = EVERY_NEED, onlyGroupIds }: { needs?: WorkNeeds; onlyGroupIds?: string[] } = {},
) {
  const task = perTaskWork(db, actor, group, needs, running, onlyGroupIds);
  const isOpen = sql`not ${task.isDone}`;
  const isOpenAndAssigned = sql`${isOpen} and ${task.hasAssignee}`;
  return db
    .select({
      groupId: sql<string>`${task.groupId}`.as('group_id'),
      taskCount: sql<number>`cast(count(*) as bigint)`.as('task_count'),
      deliveredTaskCount: asCount(sql`${task.isDone}`).as('delivered_task_count'),
      notAssignedTaskCount: asCount(sql`${isOpen} and not ${task.hasAssignee}`).as(
        'not_assigned_task_count',
      ),
      queuedTaskCount: asCount(sql`${isOpenAndAssigned} and not ${task.isCounting}`).as(
        'queued_task_count',
      ),
      workingTaskCount: asCount(sql`${isOpenAndAssigned} and ${task.isCounting}`).as(
        'working_task_count',
      ),
      estimateMinutes: asSum(sql`${task.estimateMinutes}`).as('estimate_minutes'),
      estimatedTaskCount: sql<number>`cast(count(${task.estimateMinutes}) as bigint)`.as(
        'estimated_task_count',
      ),
      workedSeconds: asSum(sql`${task.workedSeconds}`).as('worked_seconds'),
      remainingSeconds: asSum(
        sql`case when ${isOpen} then greatest(${task.estimateMinutes} * 60 - ${task.workedSeconds}, 0) end`,
      ).as('remaining_seconds'),
    })
    .from(task)
    .groupBy(task.groupId)
    .as('totals');
}

export type TotalsTable = ReturnType<typeof workTotalsBy>;

/** A group's totals, zero for a group with no visible task (it is not in the subquery). */
export function totalsColumns(totals: TotalsTable) {
  const zeroIfMissing = (column: SQL.Aliased<number>) =>
    sql<number>`coalesce(${column}, 0)`.mapWith(Number);
  return {
    taskCount: zeroIfMissing(totals.taskCount),
    deliveredTaskCount: zeroIfMissing(totals.deliveredTaskCount),
    notAssignedTaskCount: zeroIfMissing(totals.notAssignedTaskCount),
    queuedTaskCount: zeroIfMissing(totals.queuedTaskCount),
    workingTaskCount: zeroIfMissing(totals.workingTaskCount),
    estimateMinutes: zeroIfMissing(totals.estimateMinutes),
    estimatedTaskCount: zeroIfMissing(totals.estimatedTaskCount),
    workedSeconds: zeroIfMissing(totals.workedSeconds),
    remainingSeconds: zeroIfMissing(totals.remainingSeconds),
  };
}

/** The keys of the list columns that sort by a total, with what each sorts by. */
export type TotalSortKey =
  | 'workedHours'
  | 'remainingHours'
  | 'totalHours'
  | 'hoursProgress'
  | 'notAssignedTasks'
  | 'queuedTasks'
  | 'workingTasks'
  | 'deliveredTasks'
  | 'totalTasks'
  | 'tasksProgress';

const TOTAL_SORT_KEYS: ReadonlySet<string> = new Set<TotalSortKey>([
  'workedHours',
  'remainingHours',
  'totalHours',
  'hoursProgress',
  'notAssignedTasks',
  'queuedTasks',
  'workingTasks',
  'deliveredTasks',
  'totalTasks',
  'tasksProgress',
]);

export function isTotalSortKey(key: string): key is TotalSortKey {
  return TOTAL_SORT_KEYS.has(key);
}

/** What a total column needs per task: the hours read the time worked, the states the people. */
export function neededFor(key: TotalSortKey): WorkNeeds {
  switch (key) {
    case 'workedHours':
    case 'remainingHours':
    case 'totalHours':
    case 'hoursProgress':
      return { worked: true, assignee: false };
    case 'notAssignedTasks':
    case 'queuedTasks':
    case 'workingTasks':
      return { worked: false, assignee: true };
    case 'deliveredTasks':
    case 'totalTasks':
    case 'tasksProgress':
      return { worked: false, assignee: false };
  }
}

/**
 * What a total column sorts by. The shares sort as nothing (last when descending) where there is
 * nothing to share: no task, or no estimate.
 */
export function totalSortColumn(key: TotalSortKey, totals: TotalsTable): SQL {
  const worked = sql`coalesce(${totals.workedSeconds}, 0)`;
  const remaining = sql`coalesce(${totals.remainingSeconds}, 0)`;
  switch (key) {
    case 'workedHours':
      return worked;
    case 'remainingHours':
      return remaining;
    case 'totalHours':
      return sql`${worked} + ${remaining}`;
    case 'hoursProgress':
      return sql`case when ${totals.estimatedTaskCount} > 0
        then ${worked}::numeric / nullif(${worked} + ${remaining}, 0) end`;
    case 'notAssignedTasks':
      return sql`coalesce(${totals.notAssignedTaskCount}, 0)`;
    case 'queuedTasks':
      return sql`coalesce(${totals.queuedTaskCount}, 0)`;
    case 'workingTasks':
      return sql`coalesce(${totals.workingTaskCount}, 0)`;
    case 'deliveredTasks':
      return sql`coalesce(${totals.deliveredTaskCount}, 0)`;
    case 'totalTasks':
      return sql`coalesce(${totals.taskCount}, 0)`;
    case 'tasksProgress':
      return sql`${totals.deliveredTaskCount}::numeric / nullif(${totals.taskCount}, 0)`;
  }
}

export const NO_WORK: WorkTotals = {
  taskCount: 0,
  deliveredTaskCount: 0,
  notAssignedTaskCount: 0,
  queuedTaskCount: 0,
  workingTaskCount: 0,
  estimateMinutes: 0,
  estimatedTaskCount: 0,
  workedSeconds: 0,
  remainingSeconds: 0,
};

/** The totals of one page's groups, by group id (for a page not sorted by a total). */
export async function totalsOfGroups(
  db: Db,
  actor: Actor,
  group: WorkGroup,
  groupIds: string[],
  running: readonly RunningDay[],
): Promise<Map<string, WorkTotals>> {
  if (groupIds.length === 0) return new Map();
  const totals = workTotalsBy(db, actor, group, running, { onlyGroupIds: groupIds });
  const rows = await db.select({ groupId: totals.groupId, ...totalsColumns(totals) }).from(totals);
  return new Map(rows.map(({ groupId, ...row }) => [groupId, row]));
}

/**
 * The project or client of a time entry's task, or null when the actor does not see that task (or
 * it has no project). A scalar subquery on purpose: each of the last days' entries looks its task
 * up by primary key. As a join, PostgreSQL read every task of the company and hashed each id
 * through the rr_ci collation to match a few thousand entries: 485 ms against about 110 ms for
 * Todos os projetos of an admin on 80,000 tasks (docs/reports/2026-12-03-scale-simulation.md, F).
 */
function groupOfEntryTask(db: Db, actor: Actor, group: WorkGroup): SQL<string | null> {
  const ofTask = db
    .select({ groupId: groupColumn(group) })
    .from(tasks)
    .$dynamic();
  const withClient =
    group === 'client' ? ofTask.innerJoin(projects, eq(projects.id, tasks.projectId)) : ofTask;
  const visibleTask = and(eq(tasks.id, timeEntries.taskId), visibleTasks(db, actor));
  return sql<string | null>`(${withClient.where(visibleTask)})`;
}

/**
 * The time entries from `fromDay` on with their task's group, as a subquery: the sums group its
 * column, so each entry's task is looked up once.
 */
function entriesFrom(db: Db, actor: Actor, group: WorkGroup, fromDay: string) {
  return db
    .select({
      groupId: groupOfEntryTask(db, actor, group).as('entry_group_id'),
      workedOn: timeEntries.workedOn,
      seconds: timeEntries.durationSeconds,
    })
    .from(timeEntries)
    .where(gte(timeEntries.workedOn, fromDay))
    .as('entry');
}

/**
 * Stopped seconds per project or client from `fromDay` on, on the visible tasks, as a subquery.
 * The entries of tasks without a project, or hidden, add up under a null group no row joins to.
 */
export function activityBy(db: Db, actor: Actor, group: WorkGroup, fromDay: string) {
  const entry = entriesFrom(db, actor, group, fromDay);
  return db
    .select({
      groupId: sql<string>`${entry.groupId}`.as('activity_group_id'),
      seconds: sql<number>`cast(sum(${entry.seconds}) as bigint)`.as('activity_seconds'),
    })
    .from(entry)
    .groupBy(entry.groupId)
    .as('activity');
}

/** Atividade of the outer query's project or client: the last days' stopped time and running timers. */
export function activityColumn(
  activity: ReturnType<typeof activityBy>,
  groupId: AnyColumn,
  runningSeconds: ReadonlyMap<string, number>,
): SQL {
  return sql`(coalesce(${activity.seconds}, 0) + ${secondsOfRow(groupId, runningSeconds)})`;
}

/** Every group, for `dailyActivityOf`. */
export const EVERY_GROUP = 'every';

/**
 * Seconds per group and day from `fromDay` on: for the rows of one page, or for every group
 * (`EVERY_GROUP`). Every group costs no more than a page's: each of the last days' entries is
 * looked up either way, and with no condition on its group it is looked up once instead of twice
 * (the entries of hidden tasks, under no group, are left out here instead). So a list can ask for
 * it alongside its page instead of after it (docs/reports/2026-12-10-projects-load.md).
 */
export async function dailyActivityOf(
  db: Db,
  actor: Actor,
  group: WorkGroup,
  groupIds: string[] | typeof EVERY_GROUP,
  fromDay: string,
  running: readonly RunningDay[],
): Promise<Map<string, DaySeconds[]>> {
  const byGroup = new Map<string, DaySeconds[]>();
  if (groupIds.length === 0) return byGroup;
  const entry = entriesFrom(db, actor, group, fromDay);
  const rows = await db
    .select({
      groupId: sql<string | null>`${entry.groupId}`,
      workedOn: entry.workedOn,
      seconds: sql<number>`cast(sum(${entry.seconds}) as bigint)`.mapWith(Number),
    })
    .from(entry)
    .where(groupIds === EVERY_GROUP ? undefined : inArray(entry.groupId, groupIds))
    .groupBy(entry.groupId, entry.workedOn);
  for (const row of rows) {
    if (row.groupId === null) continue;
    const list = byGroup.get(row.groupId) ?? [];
    list.push({ workedOn: row.workedOn, seconds: row.seconds });
    byGroup.set(row.groupId, list);
  }
  for (const day of running) {
    const groupId = group === 'project' ? day.projectId : day.clientId;
    if (groupId === null || day.workedOn < fromDay) continue;
    byGroup.set(groupId, addDaySeconds(byGroup.get(groupId) ?? [], [day]));
  }
  return byGroup;
}
