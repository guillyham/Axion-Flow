// Which time entries a time report counts: the actor's visibility and the report's filters, shared
// by every report query so the hours report, the timesheet and its exports always agree.
// The conditions read `time_entries`, `tasks` and `projects`: every query that uses them joins
// tasks on the entry's task and left-joins projects on the task's project.
import {
  taskTags,
  tasks,
  teamMembers,
  timeEntries,
  projects,
  visibleProjectIds,
  visibleTasks,
  visibleUserIds,
  type Db,
} from '@rr/db';
import type { Actor, ReportFilters } from '@rr/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lte, not, or, type SQL } from 'drizzle-orm';
import { seenPeople, type SeenTime } from '../commands/permissions.js';

/**
 * A timer still running: its saved duration means nothing yet, it is split per day from its start.
 * `running_user_id` is set exactly on those (a timer with no end, 0000_baseline.sql), and its
 * unique index finds the few running ones; testing `source` and `ended_at` read every time entry
 * of the company to find them (the scale report, the company-wide screens).
 */
export const isRunningTimer: SQL = isNotNull(timeEntries.runningUserId);

/** A saved (finished) entry worked on a day of the period: counted at its saved duration. */
export function isFinishedInPeriod(filters: ReportFilters): SQL {
  return and(
    gte(timeEntries.workedOn, filters.from),
    lte(timeEntries.workedOn, filters.to),
    not(isRunningTimer),
  )!;
}

/** A running timer that may still contribute to the period: one started on or before its last day. */
export function isRunningUpTo(filters: ReportFilters): SQL {
  return and(isRunningTimer, lte(timeEntries.workedOn, filters.to))!;
}

/**
 * Narrows a condition on `time_entries` alone (such as isFinishedInPeriod) to the entries the
 * actor may count with the report's filters.
 */
export type EntryScope = (entries: SQL) => SQL;

/**
 * The scope of a report's entries. `seen` is how far `time.see_others` reaches: without it a
 * report shows only the actor's own time, at "sua equipe" the team's.
 */
export function timeEntryScope(
  db: Db,
  actor: Actor,
  filters: ReportFilters,
  seen: SeenTime,
): EntryScope {
  const allowed = allowedEntries(db, actor, filters, seen);
  return (entries) => and(entries, tasksOfEntries(db, actor, entries), allowed)!;
}

/**
 * The tasks of the entries, as a condition on `tasks`. It changes no result: the entries are
 * joined to their tasks anyway. Without it PostgreSQL checked the visibility of every task of the
 * company before joining, say, a month of entries; ids compare through the rr_ci collation, so
 * each task checked is costly. With it, it starts from the tasks that have such entries: 1.3 to 2
 * times faster on a company of 80,000 tasks (docs/reports/2026-12-03-scale-simulation.md).
 */
function tasksOfEntries(db: Db, actor: Actor, entries: SQL): SQL {
  const taskIds = db
    .select({ id: timeEntries.taskId })
    .from(timeEntries)
    .where(and(eq(timeEntries.companyId, actor.companyId), entries));
  return inArray(tasks.id, taskIds);
}

function allowedEntries(db: Db, actor: Actor, filters: ReportFilters, seen: SeenTime): SQL {
  const conditions = [
    eq(timeEntries.companyId, actor.companyId),
    visibleTasks(db, actor),
    or(isNull(tasks.projectId), inArray(tasks.projectId, visibleProjectIds(db, actor))),
    inArray(timeEntries.userId, visibleUserIds(db, actor)),
  ];
  const people = seenPeople(db, actor, seen, timeEntries.userId);
  if (people) conditions.push(people);
  if (filters.clientId) conditions.push(eq(projects.clientId, filters.clientId));
  if (filters.projectId) conditions.push(eq(tasks.projectId, filters.projectId));
  if (filters.boardId) conditions.push(eq(tasks.boardId, filters.boardId));
  if (filters.userId) conditions.push(eq(timeEntries.userId, filters.userId));
  if (filters.teamId)
    conditions.push(inArray(timeEntries.userId, teamUserIds(db, actor, filters.teamId)));
  // Every selected tag must be on the task.
  for (const tagId of filters.tagIds)
    conditions.push(
      inArray(
        tasks.id,
        db.select({ id: taskTags.taskId }).from(taskTags).where(eq(taskTags.tagId, tagId)),
      ),
    );
  return and(...conditions)!;
}

function teamUserIds(db: Db, actor: Actor, teamId: string) {
  return db
    .select({ id: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.companyId, actor.companyId), eq(teamMembers.teamId, teamId)));
}
