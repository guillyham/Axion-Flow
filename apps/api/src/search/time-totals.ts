// Hours logged on the tasks a history question found, in total and per person, for "quantas horas…"
// and "quem mais trabalhou…". The tasks come as a condition over `tasks`, so the sum covers every
// one of them, not only those the answer shows. Only time the actor may see counts (visibility.ts,
// the same rule as the task time screens). Someone else's hours also need `time.see_others` (spec
// §23), as in the time list and the time reports: without it the answer counts only the actor's own
// time, at "sua equipe" the team's. A period here is the days the time was logged.
import { tasks, timeEntries, users, visibleTasks, type Db } from '@rr/db';
import type { Actor, AskResponse } from '@rr/shared';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { seenPeople, seenTimeOf } from '../commands/permissions.js';
import type { Period } from './question-scope.js';

/** Enough for "who worked most"; the total still covers everyone. */
const PEOPLE_MAX = 10;

export type TimeTotals = NonNullable<AskResponse['totals']>;
export type TimeScope = { peopleIds: string[]; period: Period | null };

/** Hours with at most two decimals: 105 minutes are 1.75 h. */
function hoursOf(seconds: number): number {
  return Math.round((seconds / 3600) * 100) / 100;
}

export async function timeTotals(
  db: Db,
  actor: Actor,
  /** The visible tasks to add up, as a condition over `tasks`. */
  answerTasks: SQL,
  scope: TimeScope,
): Promise<TimeTotals> {
  const { period } = scope;
  const seen = await seenTimeOf(db, actor);
  const counted = and(
    eq(tasks.companyId, actor.companyId),
    answerTasks,
    // A time entry is visible when its task is (visibility.ts, visibleTimeEntryIds): checked on
    // the joined task row. Building every visible entry's id first and hashing it made "quantas
    // horas?" take 5 s at 80,000 tasks (the scale report, Perguntar).
    visibleTasks(db, actor),
    scope.peopleIds.length ? inArray(timeEntries.userId, scope.peopleIds) : undefined,
    // The same condition as the time reports (reports/time-scope.ts, allowedEntries).
    seenPeople(db, actor, seen, timeEntries.userId),
    period ? sql`${timeEntries.workedOn} between ${period.from} and ${period.to}` : undefined,
  );
  const seconds = sql<number>`coalesce(sum(${timeEntries.durationSeconds}), 0)`.mapWith(Number);
  // One pass over the time: a row per person, and the grand total as the row of no person.
  const rows = await db
    .select({
      name: users.name,
      seconds,
      taskCount: sql<number>`count(distinct ${tasks.id})`.mapWith(Number),
      isTotal: sql<boolean>`grouping(${users.id}) = 1`,
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .where(counted)
    .groupBy(sql`grouping sets ((${users.id}, ${users.name}), ())`);
  const total = rows.find((row) => row.isTotal);
  const people = rows
    .filter((row) => !row.isTotal)
    .sort(
      (first, second) => second.seconds - first.seconds || first.name.localeCompare(second.name),
    )
    .slice(0, PEOPLE_MAX);
  return {
    hours: hoursOf(total?.seconds ?? 0),
    taskCount: total?.taskCount ?? 0,
    people: people.map((person) => ({ name: person.name, hours: hoursOf(person.seconds) })),
    isOwnTimeOnly: seen === 'own',
    timeReach: seen,
  };
}
