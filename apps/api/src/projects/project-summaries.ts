// The read behind Todos os projetos (`GET /projects/summaries`) and a client's page (the same with
// `clientId`): every project the person can see, filtered (open / closed), searched (every typed
// word in the project's or the client's name), sorted by any column and cut into numbered pages.
// "Atividade" is the time worked over the last `ACTIVITY_DAYS` days, and
// the totals (tasks by state, hours) add up only the tasks the person can see (work-totals.ts).
//
// Speed (docs/reports/2026-12-10-projects-load.md): at 61,000 tasks the page's totals were most of
// the time, though the default columns show none, so the list asks for them only while it shows a
// total column (`totals=without` otherwise). The page, its count and the days of "Atividade" are
// three statements sent together, not one after the other.
import { clients, projects, visibleProjectIds, type Db } from '@rr/db';
import type {
  Actor,
  ProjectSortKey,
  ProjectSummaryPage,
  ProjectSummaryResponse,
  projectSummaryQuery,
} from '@rr/shared';
import { and, asc, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import {
  activityBy,
  activityColumn,
  readRunningWork,
  runningByGroup,
  dailyActivityOf,
  EVERY_GROUP,
  isTotalSortKey,
  NO_WORK,
  neededFor,
  totalSortColumn,
  totalsOfGroups,
  workTotalsBy,
  type TotalsTable,
} from '../company-lists/work-totals.js';
import { hasEveryWord } from '../search/name-search.js';
import { daysBetween } from '../charts/calendar-days.js';
import { activityDays, secondsPerDay } from './days.js';
import { projectFilterConditions } from './project-filter-conditions.js';

type Query = z.output<typeof projectSummaryQuery>;

function filterOf(query: Query): SQL | undefined {
  if (query.filter === 'open') return eq(projects.isClosed, false);
  if (query.filter === 'closed') return eq(projects.isClosed, true);
  return undefined;
}

function searchOf(query: Query): SQL | undefined {
  const words = (query.search ?? '').split(/\s+/).filter((word) => word !== '');
  return hasEveryWord(words, projects.name, clients.name);
}

/** Days past the desired delivery of an open project on `today`; null when it is not late. */
function daysLateColumn(today: string): SQL {
  return sql`case when not ${projects.isClosed} and ${projects.desiredDueOn} < ${today}
    then (${today}::date - ${projects.desiredDueOn}) end`;
}

/** What each sortable column sorts by. "Aberto" sorts the open ones (Sim) as the higher value. */
function sortColumn(
  key: ProjectSortKey,
  activitySeconds: SQL,
  totals: TotalsTable,
  today: string,
): SQL | typeof projects.name {
  if (isTotalSortKey(key)) return totalSortColumn(key, totals);
  switch (key) {
    case 'name':
      return projects.name;
    case 'visibility':
      return sql`${projects.isVisibleToEveryone}`;
    case 'activity':
      return activitySeconds;
    case 'isOpen':
      return sql`not ${projects.isClosed}`;
    case 'client':
      return sql`${clients.name}`;
    case 'createdAt':
      return sql`${projects.createdAt}`;
    case 'startsOn':
      return sql`${projects.startsOn}`;
    case 'closedAt':
      return sql`${projects.closedAt}`;
    case 'desiredDueOn':
      return sql`${projects.desiredDueOn}`;
    case 'daysLate':
      return daysLateColumn(today);
  }
}

function daysLateOf(row: { isClosed: boolean; desiredDueOn: string | null }, today: string) {
  if (row.isClosed || row.desiredDueOn === null || row.desiredDueOn >= today) return null;
  return daysBetween(row.desiredDueOn, today);
}

export async function projectSummaries(
  db: Db,
  actor: Actor,
  query: Query,
  timeZone: string,
  now: Date,
): Promise<ProjectSummaryPage> {
  const days = activityDays(now, timeZone);
  const today = days.at(-1)!;
  const running = await readRunningWork(db, actor, now);
  const recentRunning = running.filter((day) => day.workedOn >= days[0]!);
  const activity = activityBy(db, actor, 'project', days[0]!);
  const activitySeconds = activityColumn(
    activity,
    projects.id,
    runningByGroup(recentRunning, 'project'),
  );
  // Read only the aggregates needed by the active filters and sorting; page totals come later.
  const sortsByTotal = isTotalSortKey(query.sort);
  const fields = query.fields;
  const filteredTotals = Object.keys(fields.numbers ?? {}).filter(isTotalSortKey);
  const totalKeys = [...filteredTotals, ...(isTotalSortKey(query.sort) ? [query.sort] : [])];
  const needs = totalKeys.map(neededFor).reduce(
    (all, next) => ({
      worked: all.worked || next.worked,
      assignee: all.assignee || next.assignee,
    }),
    { worked: false, assignee: false },
  );
  const totals = workTotalsBy(db, actor, 'project', running, { needs });
  const where = and(
    inArray(projects.id, visibleProjectIds(db, actor)),
    query.clientId === undefined ? undefined : eq(projects.clientId, query.clientId),
    filterOf(query),
    searchOf(query),
    ...projectFilterConditions(fields, activitySeconds, totals, daysLateColumn(today), timeZone),
  );
  const direction = query.direction === 'asc' ? asc : desc;

  const base = db
    .select({
      id: projects.id,
      name: projects.name,
      clientId: projects.clientId,
      clientName: clients.name,
      isVisibleToEveryone: projects.isVisibleToEveryone,
      isClosed: projects.isClosed,
      createdAt: projects.createdAt,
      startsOn: projects.startsOn,
      closedAt: projects.closedAt,
      desiredDueOn: projects.desiredDueOn,
      activitySeconds: sql<number>`${activitySeconds}`.mapWith(Number),
    })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .leftJoin(activity, eq(activity.groupId, projects.id))
    .$dynamic();
  const sorted =
    sortsByTotal || filteredTotals.length > 0
      ? base.leftJoin(totals, eq(totals.groupId, projects.id))
      : base;
  const pageRows = sorted
    .where(where)
    .orderBy(
      sql`${direction(sortColumn(query.sort, activitySeconds, totals, today))} ${sql.raw(query.direction === 'asc' ? 'NULLS FIRST' : 'NULLS LAST')}`,
      asc(projects.name),
      asc(projects.id),
    )
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);

  const countBase = db
    .select({ total: count() })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .$dynamic();
  const countActivity = fields.numbers?.activity
    ? countBase.leftJoin(activity, eq(activity.groupId, projects.id))
    : countBase;
  const countTotals =
    filteredTotals.length > 0
      ? countActivity.leftJoin(totals, eq(totals.groupId, projects.id))
      : countActivity;
  const [rows, [counted], perDay] = await Promise.all([
    pageRows,
    countTotals.where(where),
    dailyActivityOf(db, actor, 'project', EVERY_GROUP, days[0]!, running),
  ]);

  const projectIds = rows.map((row) => row.id);
  const pageTotals =
    query.totals === 'with'
      ? await totalsOfGroups(db, actor, 'project', projectIds, running)
      : null;
  const items: ProjectSummaryResponse[] = rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    daysLate: daysLateOf(row, today),
    activityByDay: secondsPerDay(days, perDay.get(row.id) ?? []),
    ...(pageTotals === null ? {} : { totals: pageTotals.get(row.id) ?? NO_WORK }),
  }));
  return { items, total: counted?.total ?? 0, page: query.page, pageSize: query.pageSize };
}
