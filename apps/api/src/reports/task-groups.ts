// The timesheet with "Agrupar tarefas" on: one line per task instead of one per time entry, its
// hours summed by PostgreSQL over the period (owner, 2026-12-11). It counts exactly the entries the
// ungrouped report lists (time-scope.ts), so both have the same total.
//
// What can differ between the entries of a task is never shown as one entry's value: a line has
// everyone who worked on the task, every recorded stage, its first and last day, and whether all,
// some or none of its time was registered automatically.
import {
  boards,
  boardStages,
  clients,
  projects,
  tasks,
  taskTypes,
  timeEntries,
  users,
  visibleTaskIds,
  type Db,
} from '@rr/db';
import { IMPORTED_TIMER_NOTE, type Actor } from '@rr/shared';
import { and, asc, eq, gt, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { isAnyOf } from './time-data.js';
import { mainTask, taskColumns, type TimeRecord } from './time-records.js';
import { firstLineOfPage, PAGE_SIZE } from './timesheet-pages.js';

/** The timesheet's order without the person and day, which a task has several of. */
const taskOrder = [asc(clients.name), asc(projects.name), asc(tasks.number)];

/**
 * The running timers of the period as a joined table `timer`: the seconds and days of the lines
 * each has in it. Their saved duration and day mean nothing while they run.
 */
function runningTimers(timerLines: Map<string, TimeRecord[]>): SQL {
  const ids = [...timerLines.keys()];
  const lines = [...timerLines.values()];
  const days = lines.map((ofTimer) => ofTimer.map((line) => line.workedOn).sort());
  const seconds = lines.map((ofTimer) => ofTimer.reduce((sum, line) => sum + line.seconds, 0));
  return sql`unnest(
    ${sql.param(ids)}::char(26)[],
    ${sql.param(seconds)}::bigint[],
    ${sql.param(days.map((ofTimer) => ofTimer[0]))}::date[],
    ${sql.param(days.map((ofTimer) => ofTimer.at(-1)))}::date[]
  ) as timer(id, seconds, first_day, last_day)`;
}
const isEntrysTimer = sql`timer.id = ${timeEntries.id}`;
const entrySeconds = sql`coalesce(timer.seconds, ${timeEntries.durationSeconds})`;
const entryFirstDay = sql`coalesce(timer.first_day, ${timeEntries.workedOn})`;
const entryLastDay = sql`coalesce(timer.last_day, ${timeEntries.workedOn})`;

/** The rule of `automaticallyRegistered` (timesheet-table.ts) for an entry, in SQL. */
const isAutomatic = sql`(${timeEntries.source} = 'timer' or (${timeEntries.source} = 'imported'
  and (${timeEntries.startedAt} is not null
    or ${timeEntries.note} is not distinct from ${IMPORTED_TIMER_NOTE})))`;

/** The tasks of these entries, one line each, in the timesheet's order. */
export async function readTaskGroups(
  db: Db,
  actor: Actor,
  entries: SQL,
  timerLines: Map<string, TimeRecord[]>,
) {
  const rows = await db
    .select({
      ...taskColumns,
      people: sql<{ id: string; name: string }[]>`jsonb_agg(distinct
        jsonb_build_object('id', ${users.id}, 'name', ${users.name}))`,
      stages: sql<string[]>`coalesce(jsonb_agg(distinct ${boardStages.name})
        filter (where ${boardStages.id} is not null), '[]')`,
      firstDay: sql<string>`min(${entryFirstDay})::text`,
      lastDay: sql<string>`max(${entryLastDay})::text`,
      seconds: sql<string>`sum(${entrySeconds})`,
      isAllAutomatic: sql<boolean>`bool_and(${isAutomatic})`,
      isPartlyAutomatic: sql<boolean>`bool_or(${isAutomatic})`,
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(clients, eq(clients.id, projects.clientId))
    .leftJoin(taskTypes, eq(taskTypes.id, tasks.typeId))
    .leftJoin(boardStages, eq(boardStages.id, timeEntries.stageId))
    .leftJoin(
      mainTask,
      and(eq(mainTask.id, tasks.mainTaskId), inArray(mainTask.id, visibleTaskIds(db, actor))),
    )
    .leftJoin(runningTimers(timerLines), isEntrysTimer)
    .where(entries)
    // The ids determine every column of `taskColumns`.
    .groupBy(tasks.id, boards.id, projects.id, clients.id, taskTypes.id, mainTask.id)
    .orderBy(...taskOrder);
  return rows.map((row) => ({ ...row, seconds: Number(row.seconds) }));
}
export type TaskGroup = Awaited<ReturnType<typeof readTaskGroups>>[number];

/**
 * The tasks of one page with the totals of them all. PostgreSQL sums and orders every task but
 * returns only the page's ids; their lines are read afterwards.
 */
export async function readTaskGroupPage(
  db: Db,
  actor: Actor,
  entries: SQL,
  timerLines: Map<string, TimeRecord[]>,
  requestedPage: number,
) {
  const ordered = db
    .select({
      taskId: tasks.id,
      place: sql<string>`row_number() over (order by ${sql.join(taskOrder, sql`, `)})`.as('place'),
      totalTasks: sql<string>`count(*) over ()`.as('total_tasks'),
      totalSeconds: sql<string>`sum(sum(${entrySeconds})) over ()`.as('total_seconds'),
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(clients, eq(clients.id, projects.clientId))
    .leftJoin(runningTimers(timerLines), isEntrysTimer)
    .where(entries)
    .groupBy(tasks.id, projects.id, clients.id)
    .as('ordered');
  const firstLine = firstLineOfPage(requestedPage, ordered.totalTasks);
  const page = await db
    .select({
      taskId: ordered.taskId,
      totalTasks: ordered.totalTasks,
      totalSeconds: ordered.totalSeconds,
      firstLine,
    })
    .from(ordered)
    .where(and(gt(ordered.place, firstLine), lte(ordered.place, sql`${firstLine} + ${PAGE_SIZE}`)));
  const first = page[0];
  // No task on any page: nobody worked in the period.
  if (!first) return { rows: [], page: 1, totalRows: 0, totalSeconds: 0 };
  const isOnPage = isAnyOf(
    tasks.id,
    page.map((row) => row.taskId),
  );
  return {
    rows: await readTaskGroups(db, actor, and(entries, isOnPage)!, timerLines),
    page: Number(first.firstLine) / PAGE_SIZE + 1,
    totalRows: Number(first.totalTasks),
    totalSeconds: Number(first.totalSeconds),
  };
}
