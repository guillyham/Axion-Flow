// Hours logged on the tasks a history question found, in total and per person, for "quantas horas…"
// and "quem mais trabalhou…". The tasks come as a condition over `tasks`, so the sum covers every
// one of them, not only those the answer shows. Only time the actor may see counts (visibility.ts,
// the same rule as the task time screens). Someone else's hours also need `time.see_others` (spec
// §23), as in the time list and the time reports: without it the answer counts only the actor's own
// time, at "sua equipe" the team's. A period here is the days the time was logged.
import { tasks, timeEntries, users, visibleTasks, type Db } from '@rr/db';
import type { Actor, AskResponse } from '@rr/shared';
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { seenPeople, seenTimeOf } from '../commands/permissions.js';
import {
  readRunningDays,
  secondsById,
  totalSeconds,
  type RunningDay,
} from '../time/running-time.js';
import type { Period } from './question-scope.js';

/** Enough for "who worked most"; the total still covers everyone. */
const PEOPLE_MAX = 10;

export type TimeTotals = NonNullable<AskResponse['totals']>;
export type TimeScope = { peopleIds: string[]; period: Period | null };

/** Hours with at most two decimals: 105 minutes are 1.75 h. */
function hoursOf(seconds: number): number {
  return Math.round((seconds / 3600) * 100) / 100;
}

type PersonSeconds = { userId: string; name: string; seconds: number };

/** Each person's stopped seconds with their running timer's; one with only a timer joins them. */
function withRunning(
  stopped: readonly PersonSeconds[],
  running: readonly RunningDay[],
): PersonSeconds[] {
  const runningOf = secondsById(running, (day) => day.userId);
  const nameOf = new Map(
    [...stopped, ...running.map((day) => ({ userId: day.userId, name: day.userName }))].map(
      (person) => [person.userId, person.name],
    ),
  );
  const stoppedOf = new Map(stopped.map((person) => [person.userId, person.seconds]));
  return [...nameOf].map(([userId, name]) => ({
    userId,
    name,
    seconds: (stoppedOf.get(userId) ?? 0) + (runningOf.get(userId) ?? 0),
  }));
}

/** How many tasks have time in the answer by a running timer alone: the sum has not counted them. */
async function countOnlyRunning(
  db: Db,
  running: readonly RunningDay[],
  counted: SQL | undefined,
): Promise<number> {
  const taskIds = [...new Set(running.map((day) => day.taskId))];
  if (taskIds.length === 0) return 0;
  const alreadyCounted = await db
    .selectDistinct({ taskId: timeEntries.taskId })
    .from(timeEntries)
    .where(and(inArray(timeEntries.taskId, taskIds), counted));
  return taskIds.length - alreadyCounted.length;
}

/** The hours, and how many tasks they were looked for in: with time on them or not. */
export async function timeTotals(
  db: Db,
  actor: Actor,
  /** The visible tasks to add up, as a condition over `tasks`. */
  answerTasks: SQL,
  scope: TimeScope,
  now: Date,
): Promise<{ totals: TimeTotals; foundCount: number }> {
  const { period } = scope;
  const seen = await seenTimeOf(db, actor);
  // Found once, for the sum and the count: finding them is most of the work. A time entry is
  // visible when its task is (visibility.ts, visibleTimeEntryIds), and these tasks are.
  const found = db.$with('found').as(
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, actor.companyId), visibleTasks(db, actor), answerTasks)),
  );
  const ofThePeople = and(
    scope.peopleIds.length ? inArray(timeEntries.userId, scope.peopleIds) : undefined,
    // The same condition as the time reports (reports/time-scope.ts, allowedEntries).
    seenPeople(db, actor, seen, timeEntries.userId),
  );
  const counted = and(
    ofThePeople,
    isNull(timeEntries.runningUserId),
    period ? sql`${timeEntries.workedOn} between ${period.from} and ${period.to}` : undefined,
  );
  const seconds = sql<number>`coalesce(sum(${timeEntries.durationSeconds}), 0)`.mapWith(Number);
  // One pass over the time: a row per person, and the grand total as the row of no person.
  const rows = await db
    .with(found)
    .select({
      userId: users.id,
      name: users.name,
      seconds,
      taskCount: sql<number>`count(distinct ${timeEntries.taskId})`.mapWith(Number),
      isTotal: sql<boolean>`grouping(${users.id}) = 1`,
      foundCount: sql<number>`(select count(*) from ${found})`.mapWith(Number),
    })
    .from(timeEntries)
    .innerJoin(found, eq(found.id, timeEntries.taskId))
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .where(counted)
    .groupBy(sql`grouping sets ((${users.id}, ${users.name}), ())`);
  const total = rows.find((row) => row.isTotal);
  // Running timers count to now, each part on its day.
  const running = (
    await readRunningDays(
      db,
      actor.companyId,
      now,
      and(visibleTasks(db, actor), answerTasks, ofThePeople),
    )
  ).filter((day) => !period || (day.workedOn >= period.from && day.workedOn <= period.to));
  const stoppedPeople = rows.filter((row) => !row.isTotal);
  const people = withRunning(stoppedPeople, running)
    .sort(
      (first, second) => second.seconds - first.seconds || first.name.localeCompare(second.name),
    )
    .slice(0, PEOPLE_MAX);
  const totals = {
    hours: hoursOf((total?.seconds ?? 0) + totalSeconds(running)),
    taskCount: (total?.taskCount ?? 0) + (await countOnlyRunning(db, running, counted)),
    people: people.map((person) => ({ name: person.name, hours: hoursOf(person.seconds) })),
    isOwnTimeOnly: seen === 'own',
    timeReach: seen,
  };
  return { totals, foundCount: total?.foundCount ?? 0 };
}
