// Each task's time, for the sprint's pool and the work nobody has (sprint-capacity.ts,
// sprint-balance.ts): all of it, and the part worked on the sprint's days.
import { tasks, timeEntries, type Db } from '@rr/db';
import type { CivilPeriod } from '@rr/shared';
import { and, eq, gte, lte, sql } from 'drizzle-orm';

/**
 * A lateral subquery: the stopped time of the task of the row it is joined to, in seconds, in all
 * and on the days of `period`, read through the `time_entries` index on `task_id` for that task
 * alone. Join it with `innerJoinLateral(…, sql`true`)`; a task without time gets zeros. Joined to a
 * board's tasks as a whole, PostgreSQL read every time entry of the company to find a sprint's
 * (157,000 entries for 4,000 tasks: docs/reports/2026-12-10-sprint-screens-load.md).
 * Running timers are the caller's to add (time/running-time.ts); a task nobody is assigned to
 * cannot have one, since play assigns the person and taking them off stops it.
 */
export function timeOfEachTask(db: Db, period: CivilPeriod) {
  const inPeriod = and(
    gte(timeEntries.workedOn, period.startsOn),
    lte(timeEntries.workedOn, period.endsOn),
  );
  return db
    .select({
      workedSeconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)`.as(
        'worked_seconds',
      ),
      workedInPeriodSeconds:
        sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${inPeriod}), 0)`.as(
          'worked_in_period_seconds',
        ),
    })
    .from(timeEntries)
    .where(eq(timeEntries.taskId, tasks.id))
    .as('time_of_task');
}
