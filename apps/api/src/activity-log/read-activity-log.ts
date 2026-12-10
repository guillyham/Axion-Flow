// One page of Configurações › Log de atividades: the company's events the log lists
// (packages/shared/src/activity-log.ts), filtered by person, Ação and period, newest or oldest
// first, 25 at a time with the total, each written as a row of the table. The query repeats
// `isActivityLogEvent` word for word, so PostgreSQL reads `events_activity_log_idx` (migration
// 0018) and never the task work that is almost all of the table
// (activity-log.explain.test.ts).
import { events, isActivityLogEvent, type Db } from '@rr/db';
import {
  ACTIVITY_LOG_ACTIONS,
  ACTIVITY_LOG_PAGE_SIZE,
  ACTIVITY_LOG_SYSTEM_ACTOR,
  activityLogActionOf,
  type ActivityLogEntry,
  type ActivityLogEventType,
  type ActivityLogQuery,
  type ActivityLogResponse,
} from '@rr/shared';
import { and, asc, count, desc, eq, gte, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import { companyTimeZone } from '../commands/company-time-zone.js';
import { lookUpNames } from './names.js';
import type { NameLookup } from './sentence-kit.js';
import { describeActivity, namesNeededBy, type NameReference } from './sentences.js';

/** Actor kinds that are our own code: the log calls them all "Sistema". */
const SYSTEM_ACTOR_KINDS = ['system', 'rule'];

type EventRow = {
  id: string;
  type: ActivityLogEventType;
  entityId: string;
  actorType: string;
  actorId: string;
  payload: unknown;
  occurredAt: Date;
};

/** The start of `day` in the time zone, as a moment. */
function startOfDay(day: string, timeZone: string): SQL {
  return sql`(${day}::date)::timestamp AT TIME ZONE ${timeZone}`;
}

/** The rows the filters keep, as conditions on `events`. */
function filtersOf(companyId: string, query: ActivityLogQuery, timeZone: string): SQL {
  const conditions: SQL[] = [
    eq(events.companyId, companyId),
    isActivityLogEvent,
    // An import is thousands of lines that nobody here did (packages/shared/src/activity-log.ts).
    ne(events.actorType, 'importer'),
  ];
  if (query.action !== undefined) {
    conditions.push(inArray(events.type, [...ACTIVITY_LOG_ACTIONS[query.action]]));
  }
  if (query.actor === ACTIVITY_LOG_SYSTEM_ACTOR) {
    conditions.push(inArray(events.actorType, SYSTEM_ACTOR_KINDS));
  } else if (query.actor !== undefined) {
    conditions.push(eq(events.actorType, 'user'), eq(events.actorId, query.actor));
  }
  if (query.from !== undefined) {
    conditions.push(gte(events.occurredAt, startOfDay(query.from, timeZone)));
  }
  if (query.to !== undefined) {
    // The period includes its last day, so it ends where the next day starts.
    conditions.push(
      lt(events.occurredAt, sql`${startOfDay(query.to, timeZone)} + interval '1 day'`),
    );
  }
  return and(...conditions)!;
}

/** Who did it, as the Usuário column says it. */
function actorOf(row: EventRow, names: NameLookup): ActivityLogEntry['actor'] {
  if (row.actorType === 'user') return { kind: 'person', name: names.name('person', row.actorId) };
  if (row.actorType === 'service') {
    return { kind: 'integration', name: names.name('apiToken', row.actorId) };
  }
  return { kind: 'system', name: null };
}

/** The names of whoever did each event: people (and bots) and integrations' tokens. */
function actorReferences(rows: EventRow[]): NameReference[] {
  const references: NameReference[] = [];
  for (const row of rows) {
    if (row.actorType === 'user') references.push({ kind: 'person', id: row.actorId });
    if (row.actorType === 'service') references.push({ kind: 'apiToken', id: row.actorId });
  }
  return references;
}

/** The page's events, in the order asked for. */
async function readPage(db: Db, where: SQL, query: ActivityLogQuery): Promise<EventRow[]> {
  const order = query.sort === 'oldest' ? asc : desc;
  const rows = await db
    .select({
      id: events.id,
      type: events.type,
      entityId: events.entityId,
      actorType: events.actorType,
      actorId: events.actorId,
      payload: events.payload,
      occurredAt: events.occurredAt,
    })
    .from(events)
    .where(where)
    .orderBy(order(events.occurredAt), order(events.seq))
    .limit(ACTIVITY_LOG_PAGE_SIZE)
    .offset((query.page - 1) * ACTIVITY_LOG_PAGE_SIZE);
  // `isActivityLogEvent` in `where` keeps only the types the log lists.
  return rows as EventRow[];
}

export async function readActivityLog(
  db: Db,
  companyId: string,
  query: ActivityLogQuery,
): Promise<ActivityLogResponse> {
  const timeZone = await companyTimeZone(db, companyId);
  const where = filtersOf(companyId, query, timeZone);
  const rows = await readPage(db, where, query);
  const [counted] = await db.select({ total: count() }).from(events).where(where);

  const references = [...rows.flatMap(namesNeededBy), ...actorReferences(rows)];
  const entityIds = [...new Set(rows.map((row) => row.entityId))];
  const names = await lookUpNames(db, companyId, references, entityIds);
  return {
    items: rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      actor: actorOf(row, names),
      action: activityLogActionOf(row.type)!,
      description: describeActivity(row, names),
    })),
    total: counted?.total ?? 0,
    page: query.page,
    pageSize: ACTIVITY_LOG_PAGE_SIZE,
    timeZone,
  };
}
