// The data of time reports. The timesheet exports read every entry of the period (they list them
// all); the hours report and the on-screen timesheet read less (hours-data.ts, timesheet-data.ts)
// from the same pieces here, so all of them count exactly the same entries.
import {
  companies,
  holidays,
  tags,
  taskTags,
  teamMembers,
  teams,
  timeDayJustifications,
  users,
  userTimeOff,
  userWorkSchedules,
  visibleUserIds,
  type Db,
} from '@rr/db';
import type { Actor, ReportFilters } from '@rr/shared';
import { and, asc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { actorCan } from '../commands/permissions.js';
import { reportFilterLabels, reportOptions } from './options.js';
import { readTimeRecords, splitRunningTimers } from './time-records.js';
import { isFinishedInPeriod, isRunningUpTo, timeEntryScope } from './time-scope.js';

/**
 * `column` is one of `ids`, with the ids sent as one array parameter. `inArray` sends one bind
 * parameter per id, and PostgreSQL refuses a statement with more than 65,535: a long period of a
 * large company has time on more tasks than that.
 */
export function isAnyOf(column: AnyPgColumn, ids: string[]): SQL {
  return sql`${column} = any(${sql.param(ids)}::char(26)[])`;
}

/** What every time report starts from: the company and whether the actor sees others' time. */
export async function readReportAccess(db: Db, actor: Actor) {
  const [company] = await db.select().from(companies).where(eq(companies.id, actor.companyId));
  const seeOthers = await actorCan(db, actor, 'time.see_others');
  return { company: company!, seeOthers };
}

/** The labels of the report's filters, for headers and the export cover. */
export async function readFilterLabels(db: Db, actor: Actor, filters: ReportFilters, now: Date) {
  return reportFilterLabels(filters, await reportOptions(db, actor, now));
}

/** Work schedules, time off and holidays of these people: their capacity in the period. */
export async function readCapacity(
  db: Db,
  actor: Actor,
  filters: ReportFilters,
  userIds: string[],
) {
  const [schedules, timeOff, calendar] = await Promise.all([
    userIds.length
      ? db.select().from(userWorkSchedules).where(inArray(userWorkSchedules.userId, userIds))
      : [],
    userIds.length
      ? db
          .select()
          .from(userTimeOff)
          .where(
            and(
              inArray(userTimeOff.userId, userIds),
              lte(userTimeOff.startsOn, filters.to),
              gte(userTimeOff.endsOn, filters.from),
            ),
          )
      : [],
    db
      .select()
      .from(holidays)
      .where(
        and(
          eq(holidays.companyId, actor.companyId),
          or(
            isNull(holidays.userId),
            userIds.length ? inArray(holidays.userId, userIds) : undefined,
          ),
        ),
      ),
  ]);
  return { schedules, timeOff, holidays: calendar };
}

/** The teams of these people and the tags of these tasks, for the timesheet's columns. */
export async function readTeamsAndTags(db: Db, actor: Actor, userIds: string[], taskIds: string[]) {
  const [memberships, taskTagRows] = await Promise.all([
    userIds.length
      ? db
          .select({
            userId: teamMembers.userId,
            id: teams.id,
            name: teams.name,
            joinedAt: teamMembers.createdAt,
          })
          .from(teamMembers)
          .innerJoin(teams, eq(teams.id, teamMembers.teamId))
          .where(
            and(eq(teamMembers.companyId, actor.companyId), inArray(teamMembers.userId, userIds)),
          )
      : [],
    taskIds.length
      ? db
          .select({ taskId: taskTags.taskId, name: tags.name })
          .from(taskTags)
          .innerJoin(tags, eq(tags.id, taskTags.tagId))
          .where(isAnyOf(taskTags.taskId, taskIds))
      : [],
  ]);
  return { memberships, taskTagRows };
}

/** Day justifications of the period. */
export async function readJustifications(
  db: Db,
  actor: Actor,
  filters: ReportFilters,
  seeOthers: boolean,
) {
  // Daily justifications are independent of task/client filters (as in the reference's third tab).
  return db
    .select({
      date: timeDayJustifications.workedOn,
      user: users.name,
      reason: timeDayJustifications.reason,
      details: timeDayJustifications.details,
    })
    .from(timeDayJustifications)
    .innerJoin(users, eq(users.id, timeDayJustifications.userId))
    .where(
      and(
        eq(timeDayJustifications.companyId, actor.companyId),
        gte(timeDayJustifications.workedOn, filters.from),
        lte(timeDayJustifications.workedOn, filters.to),
        inArray(users.id, visibleUserIds(db, actor)),
        seeOthers ? undefined : eq(users.id, actor.userId ?? ''),
        filters.userId ? eq(users.id, filters.userId) : undefined,
        filters.teamId
          ? inArray(
              users.id,
              db
                .select({ id: teamMembers.userId })
                .from(teamMembers)
                .where(eq(teamMembers.teamId, filters.teamId)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(timeDayJustifications.workedOn), asc(users.name));
}

/** Every timesheet line of the period, with all it needs: what the exports list. */
export async function reportTimeData(db: Db, actor: Actor, filters: ReportFilters, now: Date) {
  const { company, seeOthers } = await readReportAccess(db, actor);
  const scope = timeEntryScope(db, actor, filters, seeOthers);
  const records = await readTimeRecords(
    db,
    actor,
    scope(or(isFinishedInPeriod(filters), isRunningUpTo(filters))!),
  );
  const rows = await splitRunningTimers(
    db,
    actor.companyId,
    company.timezone,
    records,
    filters,
    now,
  );
  const userIds = [...new Set(rows.map((row) => row.userId))];
  const taskIds = [...new Set(rows.map((row) => row.taskId))];
  const [teamsAndTags, capacity, filterLabels] = await Promise.all([
    readTeamsAndTags(db, actor, userIds, taskIds),
    readCapacity(db, actor, filters, userIds),
    readFilterLabels(db, actor, filters, now),
  ]);
  const justifications = await readJustifications(db, actor, filters, seeOthers);
  return {
    company,
    filters,
    now,
    rows,
    ...teamsAndTags,
    ...capacity,
    justifications,
    filterLabels,
  };
}
export type ReportTimeData = Awaited<ReturnType<typeof reportTimeData>>;
