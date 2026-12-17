// The read behind Todos os clientes (`GET /clients/summaries`): every client the person can see,
// filtered (active / inactive), searched (every typed word in the name or the code), sorted by any
// column and cut into numbered pages. Each client adds up its projects' tasks the person can see
// (work-totals.ts): a total never shows hidden work.
import { clients, projects, visibleClientIds, type Db } from '@rr/db';
import type {
  Actor,
  ClientSortKey,
  ClientSummaryPage,
  ClientSummaryResponse,
  clientSummaryQuery,
} from '@rr/shared';
import { and, asc, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { activityDays, secondsPerDay } from '../projects/days.js';
import { hasEveryWord } from '../search/name-search.js';
import {
  activityBy,
  activityColumn,
  readRunningWork,
  runningByGroup,
  dailyActivityOf,
  isTotalSortKey,
  NO_WORK,
  neededFor,
  totalSortColumn,
  totalsOfGroups,
  workTotalsBy,
  type TotalsTable,
} from './work-totals.js';

type Query = z.output<typeof clientSummaryQuery>;

/** How many projects each client has (every one: projects are not hidden from who sees clients). */
function projectsPerClient(db: Db) {
  return db
    .select({
      clientId: projects.clientId,
      projectCount: sql<number>`cast(count(*) as bigint)`.as('project_count'),
    })
    .from(projects)
    .groupBy(projects.clientId)
    .as('client_projects');
}

type ProjectCounts = ReturnType<typeof projectsPerClient>;

function filterOf(query: Query): SQL | undefined {
  if (query.filter === 'active') return eq(clients.isActive, true);
  if (query.filter === 'inactive') return eq(clients.isActive, false);
  return undefined;
}

function searchOf(query: Query): SQL | undefined {
  const words = (query.search ?? '').split(/\s+/).filter((word) => word !== '');
  return hasEveryWord(words, clients.name, clients.code);
}

function sortColumn(
  key: ClientSortKey,
  activitySeconds: SQL,
  totals: TotalsTable,
  projectCounts: ProjectCounts,
): SQL {
  if (isTotalSortKey(key)) return totalSortColumn(key, totals);
  switch (key) {
    case 'code':
      return sql`${clients.code}`;
    case 'name':
      return sql`${clients.name}`;
    case 'activity':
      return activitySeconds;
    case 'isActive':
      return sql`${clients.isActive}`;
    case 'projectCount':
      return sql`coalesce(${projectCounts.projectCount}, 0)`;
  }
}

export async function clientSummaries(
  db: Db,
  actor: Actor,
  query: Query,
  timeZone: string,
  now: Date,
): Promise<ClientSummaryPage> {
  const days = activityDays(now, timeZone);
  const running = await readRunningWork(db, actor, now);
  const recentRunning = running.filter((day) => day.workedOn >= days[0]!);
  const activity = activityBy(db, actor, 'client', days[0]!);
  const activitySeconds = activityColumn(
    activity,
    clients.id,
    runningByGroup(recentRunning, 'client'),
  );
  const projectCounts = projectsPerClient(db);
  // Every client's totals only when the page is sorted by one, and then only that total's (each
  // costs a pass over all the tasks); the page's own totals are read below.
  const totals = workTotalsBy(db, actor, 'client', running, {
    needs: isTotalSortKey(query.sort) ? neededFor(query.sort) : undefined,
  });
  const where = and(
    inArray(clients.id, visibleClientIds(db, actor)),
    filterOf(query),
    searchOf(query),
  );
  const direction = query.direction === 'asc' ? asc : desc;

  const base = db
    .select({
      id: clients.id,
      name: clients.name,
      code: clients.code,
      isActive: clients.isActive,
      projectCount: sql<number>`coalesce(${projectCounts.projectCount}, 0)`.mapWith(Number),
      activitySeconds: sql<number>`${activitySeconds}`.mapWith(Number),
    })
    .from(clients)
    .leftJoin(projectCounts, eq(projectCounts.clientId, clients.id))
    .leftJoin(activity, eq(activity.groupId, clients.id))
    .$dynamic();
  const sorted = isTotalSortKey(query.sort)
    ? base.leftJoin(totals, eq(totals.groupId, clients.id))
    : base;
  const rows = await sorted
    .where(where)
    .orderBy(
      sql`${direction(sortColumn(query.sort, activitySeconds, totals, projectCounts))} ${sql.raw(query.direction === 'asc' ? 'NULLS FIRST' : 'NULLS LAST')}`,
      asc(clients.name),
      asc(clients.id),
    )
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);

  const [counted] = await db.select({ total: count() }).from(clients).where(where);

  const clientIds = rows.map((row) => row.id);
  const [perDay, pageTotals] = await Promise.all([
    dailyActivityOf(db, actor, 'client', clientIds, days[0]!, running),
    totalsOfGroups(db, actor, 'client', clientIds, running),
  ]);
  const items: ClientSummaryResponse[] = rows.map((row) => ({
    ...row,
    activityByDay: secondsPerDay(days, perDay.get(row.id) ?? []),
    totals: pageTotals.get(row.id) ?? NO_WORK,
  }));
  return { items, total: counted?.total ?? 0, page: query.page, pageSize: query.pageSize };
}
