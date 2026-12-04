// How each personal automation has been running, for its card in the builder (plan 2026-12-03,
// batch 1): runs in the last 30 days, the latest run and the latest problem, read from the run log
// (`personal_automation_runs`). A run "has a problem" when at least one of its actions was skipped.
import { personalAutomationRuns, tasks, type Db, type Tx } from '@rr/db';
import type { PersonalAutomationStats } from '@rr/shared';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;

export const noRuns: PersonalAutomationStats = {
  runsLast30Days: 0,
  lastRanAt: null,
  lastTaskNumber: null,
  problemsLast30Days: 0,
  lastProblem: null,
};

/** Stats per rule id; rules that never ran are absent (use `noRuns`). */
export async function readAutomationStats(
  db: Db | Tx,
  companyId: string,
  automationIds: string[],
  now: Date,
): Promise<Map<string, PersonalAutomationStats>> {
  const stats = new Map<string, PersonalAutomationStats>();
  if (automationIds.length === 0) return stats;
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const forRules = and(
    eq(personalAutomationRuns.companyId, companyId),
    inArray(personalAutomationRuns.automationId, automationIds),
  );

  const counts = await db
    .select({
      automationId: personalAutomationRuns.automationId,
      runs: sql<number>`count(*)::int`,
      problems: sql<number>`count(*) filter (where ${personalAutomationRuns.skippedActionCount} > 0)::int`,
    })
    .from(personalAutomationRuns)
    .where(and(forRules, gte(personalAutomationRuns.ranAt, since)))
    .groupBy(personalAutomationRuns.automationId);
  for (const count of counts)
    stats.set(count.automationId, {
      ...noRuns,
      runsLast30Days: count.runs,
      problemsLast30Days: count.problems,
    });

  for (const latest of await latestRuns(db, forRules!, false)) {
    const entry = stats.get(latest.automationId) ?? { ...noRuns };
    entry.lastRanAt = latest.ranAt.toISOString();
    entry.lastTaskNumber = latest.taskNumber;
    stats.set(latest.automationId, entry);
  }
  for (const problem of await latestRuns(db, forRules!, true)) {
    const entry = stats.get(problem.automationId) ?? { ...noRuns };
    entry.lastProblem = {
      reason: problem.skipReason ?? 'failed',
      taskNumber: problem.taskNumber,
      at: problem.ranAt.toISOString(),
    };
    stats.set(problem.automationId, entry);
  }
  return stats;
}

/** The newest run of each rule (only runs with a skipped action, when `problemsOnly`). */
async function latestRuns(db: Db | Tx, forRules: ReturnType<typeof and>, problemsOnly: boolean) {
  const where = problemsOnly
    ? and(forRules, sql`${personalAutomationRuns.skippedActionCount} > 0`)
    : forRules;
  return (
    db
      .selectDistinctOn([personalAutomationRuns.automationId], {
        automationId: personalAutomationRuns.automationId,
        ranAt: personalAutomationRuns.ranAt,
        skipReason: personalAutomationRuns.skipReason,
        taskNumber: tasks.number,
      })
      .from(personalAutomationRuns)
      .leftJoin(tasks, eq(tasks.id, personalAutomationRuns.taskId))
      .where(where)
      // Runs of one command share its instant, so the id (a ULID, created in order) breaks the tie.
      .orderBy(
        personalAutomationRuns.automationId,
        desc(personalAutomationRuns.ranAt),
        desc(personalAutomationRuns.id),
      )
  );
}
