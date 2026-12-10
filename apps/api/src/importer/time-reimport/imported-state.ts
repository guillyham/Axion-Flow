// What the database says about the first import, for `pnpm time:reimport`: where Runrun.it's
// history starts, and which tasks have imported time in the scope.
import { externalRefs, tasks, timeEntries, type Db } from '@rr/db';
import { and, eq, gte, min, sql } from 'drizzle-orm';
import { SOURCE } from '../imported-rows.js';
import { LAST_IMPORTED_DAY } from './runrunit-time.js';

const importedTaskRefs = (companyId: string) =>
  and(
    eq(externalRefs.companyId, companyId),
    eq(externalRefs.source, SOURCE),
    eq(externalRefs.entityType, 'task'),
  );

/**
 * The first day of Runrun.it's history: the oldest imported task's creation there (the import keeps
 * Runrun.it's `created_at`). No time can be older, so the day report starts here.
 */
export async function firstRunrunitDay(db: Db, companyId: string): Promise<string> {
  const [row] = await db
    .select({ first: min(tasks.createdAt) })
    .from(externalRefs)
    .innerJoin(tasks, eq(tasks.id, externalRefs.internalId))
    .where(importedTaskRefs(companyId));
  return row?.first ? row.first.toISOString().slice(0, 10) : LAST_IMPORTED_DAY;
}

/** Runrun.it ids of the tasks with an imported entry dated on or after `from`. */
export async function importedTaskIdsFrom(
  db: Db,
  companyId: string,
  from: string,
): Promise<Set<number>> {
  const rows = await db
    .selectDistinct({ externalId: externalRefs.externalId })
    .from(timeEntries)
    .innerJoin(externalRefs, eq(externalRefs.internalId, timeEntries.taskId))
    .where(
      and(
        importedTaskRefs(companyId),
        eq(timeEntries.companyId, companyId),
        eq(timeEntries.source, 'imported'),
        gte(timeEntries.workedOn, from),
      ),
    );
  return new Set(rows.map((row) => Number(row.externalId)));
}

/** The month (`YYYY-MM`) of a day. */
export const monthOf = (day: string) => day.slice(0, 7);

/** Seconds of imported time on or after `from`, by person and month. */
export async function importedSecondsByPersonAndMonth(
  db: Db,
  companyId: string,
  from: string,
): Promise<{ userId: string; month: string; seconds: number }[]> {
  const month = sql<string>`to_char(${timeEntries.workedOn}, 'YYYY-MM')`;
  return db
    .select({
      userId: timeEntries.userId,
      month,
      seconds: sql<number>`sum(${timeEntries.durationSeconds})::bigint`,
    })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.companyId, companyId),
        eq(timeEntries.source, 'imported'),
        gte(timeEntries.workedOn, from),
      ),
    )
    .groupBy(timeEntries.userId, month);
}
