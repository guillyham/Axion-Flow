// The data of the hours report: seconds per person and project, summed by PostgreSQL. The report
// only shows totals per client, person and project, so reading every entry of a year (76,000 rows
// on a company of 80,000 tasks, 5.6 s) was wasted work (docs/reports/2026-12-03-scale-simulation.md,
// section D). Running timers are few and are split per day in JavaScript, as everywhere else.
import { clients, projects, tasks, timeEntries, users, type Db } from '@rr/db';
import type { Actor, ReportFilters } from '@rr/shared';
import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { readCapacity, readFilterLabels, readReportAccess } from './time-data.js';
import { readTimeRecords, splitRunningTimers } from './time-records.js';
import {
  isFinishedInPeriod,
  isRunningUpTo,
  timeEntryScope,
  type EntryScope,
} from './time-scope.js';

/** Seconds of one person on one project (or on tasks without a project). */
export type HoursRow = {
  clientId: string | null;
  client: string | null;
  projectId: string | null;
  project: string | null;
  userId: string;
  user: string;
  avatar: string | null;
  seconds: number;
};

/** The saved entries of the period, summed per person and project. */
async function readFinishedTotals(db: Db, scopedEntries: SQL) {
  const totals = db
    .select({
      userId: timeEntries.userId,
      projectId: tasks.projectId,
      seconds: sql<string>`sum(${timeEntries.durationSeconds})`.as('seconds'),
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(scopedEntries)
    .groupBy(timeEntries.userId, tasks.projectId)
    .as('totals');
  const rows = await db
    .select({
      clientId: clients.id,
      client: clients.name,
      projectId: projects.id,
      project: projects.name,
      userId: users.id,
      user: users.name,
      avatar: users.avatarFileKey,
      seconds: totals.seconds,
    })
    .from(totals)
    .innerJoin(users, eq(users.id, totals.userId))
    .leftJoin(projects, eq(projects.id, totals.projectId))
    .leftJoin(clients, eq(clients.id, projects.clientId))
    // hoursReport sorts by name and keeps this order among equal names: the timesheet's order.
    .orderBy(asc(clients.name), asc(projects.name), asc(users.name));
  return rows.map((row) => ({ ...row, seconds: Number(row.seconds) }));
}

/** The pieces of running timers that fall in the period, as rows of the same shape. */
async function readRunningTimerRows(
  db: Db,
  actor: Actor,
  filters: ReportFilters,
  timezone: string,
  scope: EntryScope,
  now: Date,
): Promise<HoursRow[]> {
  const timers = await readTimeRecords(db, actor, scope(isRunningUpTo(filters)));
  const pieces = await splitRunningTimers(db, actor.companyId, timezone, timers, filters, now);
  return pieces.map((piece) => ({
    clientId: piece.clientId,
    client: piece.client,
    projectId: piece.projectId,
    project: piece.project,
    userId: piece.userId,
    user: piece.user,
    avatar: piece.avatar,
    seconds: piece.seconds,
  }));
}

export async function reportHoursData(db: Db, actor: Actor, filters: ReportFilters, now: Date) {
  const { company, seeOthers } = await readReportAccess(db, actor);
  const scope = timeEntryScope(db, actor, filters, seeOthers);
  const [finished, running, filterLabels] = await Promise.all([
    readFinishedTotals(db, scope(isFinishedInPeriod(filters))),
    readRunningTimerRows(db, actor, filters, company.timezone, scope, now),
    readFilterLabels(db, actor, filters, now),
  ]);
  const rows: HoursRow[] = [...finished, ...running];
  const userIds = [...new Set(rows.map((row) => row.userId))];
  const capacity = await readCapacity(db, actor, filters, userIds);
  return { company, filters, now, rows, ...capacity, filterLabels };
}
export type HoursReportData = Awaited<ReturnType<typeof reportHoursData>>;
