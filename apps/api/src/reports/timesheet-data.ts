// The data of one page of the on-screen timesheet. The screen shows 50 lines at a time, so
// PostgreSQL sums the totals and finds the page, and only the page's entries are read in full.
// Reading every entry of the period took 8 s for a month of a company of 800,000 tasks
// (docs/reports/2026-12-03-scale-simulation.md, section D).
//
// A running timer is one entry but one line per day it ran in the period, so pages are counted in
// lines: each entry weighs one line, a running timer as many as its pieces.
import { clients, projects, tasks, timeEntries, users, type Db } from '@rr/db';
import type { Actor, ReportFilters } from '@rr/shared';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import {
  readFilterLabels,
  readJustifications,
  readReportAccess,
  readTeamsAndTags,
} from './time-data.js';
import {
  readTimeRecords,
  splitRunningTimers,
  timesheetOrder,
  type TimeRecord,
} from './time-records.js';
import {
  isFinishedInPeriod,
  isRunningTimer,
  isRunningUpTo,
  timeEntryScope,
  type EntryScope,
} from './time-scope.js';

export const PAGE_SIZE = 50;

/** The requested page, or the last one when it is past the end (as readPageEntries does in SQL). */
export const boundedPage = (page: number, count: number) =>
  Math.min(page, Math.max(1, Math.ceil(count / PAGE_SIZE)));

/** Each running timer of the scope with its lines in the period (none when it ran outside it). */
async function readRunningTimerLines(
  db: Db,
  actor: Actor,
  filters: ReportFilters,
  timezone: string,
  scope: EntryScope,
  now: Date,
): Promise<Map<string, TimeRecord[]>> {
  const timers = await readTimeRecords(db, actor, scope(isRunningUpTo(filters)));
  const pieces = await splitRunningTimers(db, actor.companyId, timezone, timers, filters, now);
  const lines = new Map<string, TimeRecord[]>(timers.map((timer) => [timer.id, []]));
  for (const piece of pieces) lines.get(piece.id)!.push(piece);
  return lines;
}

/** A line count per entry: one, or for a running timer the number of days it ran in the period. */
function linesOfEntry(timerLines: Map<string, TimeRecord[]>): SQL<number> {
  const timerWeights = [...timerLines].map(([id, lines]) => sql`when ${id} then ${lines.length}`);
  if (timerWeights.length === 0) return sql<number>`1`;
  return sql<number>`(case ${timeEntries.id} ${sql.join(timerWeights, sql` `)} else 1 end)`;
}

/**
 * One pass over the entries in timesheet order, so the period's entries are joined and sorted
 * once: the number of lines and the saved seconds of them all, and the ids of the entries with a
 * line on the requested page (the last page when the request is past the end). Only these ids
 * leave PostgreSQL; their lines are read afterwards.
 */
async function readPageEntries(
  db: Db,
  entries: SQL,
  timerLines: Map<string, TimeRecord[]>,
  requestedPage: number,
) {
  const lines = linesOfEntry(timerLines);
  // A running timer's saved duration means nothing yet: its pieces carry its seconds.
  const savedSeconds = sql`case when ${isRunningTimer} then 0
    else ${timeEntries.durationSeconds} end`;
  const ordered = db
    .select({
      id: timeEntries.id,
      lines: lines.as('lines'),
      // Lines up to and including this entry's, counted in the order of readTimeRecords.
      linesThrough: sql<string>`sum(${lines}) over (order by ${sql.join(timesheetOrder, sql`, `)}
        rows unbounded preceding)`.as('lines_through'),
      totalLines: sql<string>`sum(${lines}) over ()`.as('total_lines'),
      totalSavedSeconds: sql<string>`sum(${savedSeconds}) over ()`.as('total_saved_seconds'),
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(clients, eq(clients.id, projects.clientId))
    .where(entries)
    .as('ordered');
  const lastPageFirstLine = sql`(ceil(${ordered.totalLines}::numeric / ${PAGE_SIZE}) - 1)
    * ${PAGE_SIZE}`;
  const requestedFirstLine = (requestedPage - 1) * PAGE_SIZE;
  const firstLine = sql<string>`least(${requestedFirstLine}, greatest(0, ${lastPageFirstLine}))`;
  const rows = await db
    .select({
      id: ordered.id,
      lines: ordered.lines,
      linesThrough: ordered.linesThrough,
      totalLines: ordered.totalLines,
      totalSavedSeconds: ordered.totalSavedSeconds,
      firstLine,
    })
    .from(ordered)
    .where(
      and(
        sql`${ordered.linesThrough} > ${firstLine}`,
        sql`${ordered.linesThrough} - ${ordered.lines} < ${firstLine} + ${PAGE_SIZE}`,
      ),
    )
    .orderBy(asc(ordered.linesThrough));
  const first = rows[0];
  // No row on any page: there is no entry at all.
  if (!first) return { ids: [], page: 1, totalLines: 0, totalSavedSeconds: 0, skippedLines: 0 };
  const pageFirstLine = Number(first.firstLine);
  return {
    ids: rows.map((row) => row.id),
    page: pageFirstLine / PAGE_SIZE + 1,
    totalLines: Number(first.totalLines),
    totalSavedSeconds: Number(first.totalSavedSeconds),
    // Lines of the first entry that belong to the previous page (a running timer's earlier days).
    skippedLines: pageFirstLine - (Number(first.linesThrough) - Number(first.lines)),
  };
}

/** The lines of these entries, read in full, running timers split per day. */
async function readLines(
  db: Db,
  actor: Actor,
  ids: string[],
  timerLines: Map<string, TimeRecord[]>,
): Promise<TimeRecord[]> {
  if (ids.length === 0) return [];
  const records = await readTimeRecords(db, actor, inArray(timeEntries.id, ids));
  return records.flatMap((record) => timerLines.get(record.id) ?? [record]);
}

export async function reportTimesheetData(
  db: Db,
  actor: Actor,
  filters: ReportFilters,
  now: Date,
  requestedPage: number,
) {
  const { company, seeOthers } = await readReportAccess(db, actor);
  const scope = timeEntryScope(db, actor, filters, seeOthers);
  const [timerLines, filterLabels, justifications] = await Promise.all([
    readRunningTimerLines(db, actor, filters, company.timezone, scope, now),
    readFilterLabels(db, actor, filters, now),
    readJustifications(db, actor, filters, seeOthers),
  ]);
  // Running timers with no line in the period have no place on any page.
  const timersWithLines = new Map([...timerLines].filter(([, lines]) => lines.length > 0));
  const entries = scope(
    timersWithLines.size
      ? or(isFinishedInPeriod(filters), inArray(timeEntries.id, [...timersWithLines.keys()]))!
      : isFinishedInPeriod(filters),
  );
  const page = await readPageEntries(db, entries, timersWithLines, requestedPage);
  const pageLines = await readLines(db, actor, page.ids, timersWithLines);
  const rows = pageLines.slice(page.skippedLines, page.skippedLines + PAGE_SIZE);
  const timerSeconds = [...timersWithLines.values()]
    .flat()
    .reduce((total, line) => total + line.seconds, 0);
  const teamsAndTags = await readTeamsAndTags(
    db,
    actor,
    [...new Set(rows.map((row) => row.userId))],
    [...new Set(rows.map((row) => row.taskId))],
  );
  return {
    company,
    filters,
    now,
    filterLabels,
    totalRows: page.totalLines,
    totalSeconds: page.totalSavedSeconds + timerSeconds,
    page: page.page,
    rows,
    ...teamsAndTags,
    justifications,
  };
}
export type TimesheetData = Awaited<ReturnType<typeof reportTimesheetData>>;
