// Time entries with everything a timesheet line shows: one row per saved entry, enriched without
// joins that multiply its duration, and running timers split into one line per day they ran.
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
import { scheduledTimerPieces, type Actor, type ReportFilters } from '@rr/shared';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { readTimerSchedules } from '../commands/timer-schedules.js';

/**
 * The order of timesheet lines: client, project, person, task, day, then entry (so pages never
 * shift). Task before day is the order of the Runrun.it export. A running timer's day lines stay
 * together where its entry sorts.
 */
export const timesheetOrder = [
  asc(clients.name),
  asc(projects.name),
  asc(users.name),
  asc(tasks.number),
  asc(timeEntries.workedOn),
  asc(timeEntries.id),
];

/** The task's main task, joined only when the actor may see it. */
export const mainTask = alias(tasks, 'report_main_task');

/** What a timesheet line shows of its task, the same for every entry of it. */
export const taskColumns = {
  taskId: tasks.id,
  board: boards.name,
  clientId: clients.id,
  client: clients.name,
  clientCode: clients.code,
  projectId: projects.id,
  project: projects.name,
  type: taskTypes.name,
  mainTaskNumber: mainTask.number,
  mainTaskTitle: mainTask.title,
  taskNumber: tasks.number,
  taskTitle: tasks.title,
  urgent: tasks.isUrgent,
};

/** The entries matching `condition` (see time-scope.ts), in timesheet order. */
export function readTimeRecords(db: Db, actor: Actor, condition: SQL) {
  return db
    .select({
      ...taskColumns,
      id: timeEntries.id,
      userId: users.id,
      user: users.name,
      avatar: users.avatarFileKey,
      workedOn: timeEntries.workedOn,
      seconds: timeEntries.durationSeconds,
      source: timeEntries.source,
      startedAt: timeEntries.startedAt,
      endedAt: timeEntries.endedAt,
      note: timeEntries.note,
      stage: boardStages.name,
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
    .where(condition)
    .orderBy(...timesheetOrder);
}
export type TimeRecord = Awaited<ReturnType<typeof readTimeRecords>>[number];

/**
 * Replaces each running timer by its pieces on the days of the period, counted up to `now` and only
 * within its person's schedule; other records pass through unchanged.
 */
export async function splitRunningTimers(
  db: Db,
  companyId: string,
  timezone: string,
  records: TimeRecord[],
  filters: ReportFilters,
  now: Date,
): Promise<TimeRecord[]> {
  const running = records.filter((row) => row.source === 'timer' && row.endedAt === null);
  if (running.length === 0) return records;
  const schedules = await readTimerSchedules(
    db,
    companyId,
    running.map((row) => row.userId),
    timezone,
  );
  return records.flatMap((row) => {
    if (row.source !== 'timer' || row.endedAt !== null || !row.startedAt) return [row];
    return scheduledTimerPieces(
      row.startedAt,
      new Date(Math.max(row.startedAt.getTime(), now.getTime())),
      schedules.get(row.userId)!,
    )
      .filter((piece) => piece.workedOn >= filters.from && piece.workedOn <= filters.to)
      .map((piece) => ({ ...row, workedOn: piece.workedOn, seconds: piece.durationSeconds }));
  });
}
