// How each board rule "Criar em outro quadro" has been running, for its card ("12 vezes em 30 dias ·
// 2 sem estimativa"): read from its run log (`board_automation_runs`). A problem is a run that
// created nothing; a run that created a task without some planned hours counts apart.
import { boardAutomationRuns, tasks, type Db, type Tx } from '@rr/db';
import type { BoardAutomationStats } from '@rr/shared';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;

export const noBoardRuns: BoardAutomationStats = {
  runsLast30Days: 0,
  missingEstimatesLast30Days: 0,
  problemsLast30Days: 0,
  lastProblem: null,
};

/** Stats per rule id; rules that never ran are absent (use `noBoardRuns`). */
export async function readBoardAutomationStats(
  db: Db | Tx,
  automationIds: string[],
  now: Date,
): Promise<Map<string, BoardAutomationStats>> {
  const stats = new Map<string, BoardAutomationStats>();
  if (automationIds.length === 0) return stats;
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const ofRules = inArray(boardAutomationRuns.automationId, automationIds);

  const counts = await db
    .select({
      automationId: boardAutomationRuns.automationId,
      runs: sql<number>`count(*)::int`,
      missing: sql<number>`count(*) filter (where ${boardAutomationRuns.missingEstimateCount} > 0)::int`,
      problems: sql<number>`count(*) filter (where ${boardAutomationRuns.outcome} = 'skipped')::int`,
    })
    .from(boardAutomationRuns)
    .where(and(ofRules, gte(boardAutomationRuns.ranAt, since)))
    .groupBy(boardAutomationRuns.automationId);
  for (const count of counts) {
    stats.set(count.automationId, {
      ...noBoardRuns,
      runsLast30Days: count.runs,
      missingEstimatesLast30Days: count.missing,
      problemsLast30Days: count.problems,
    });
  }

  const latestProblems = await db
    .selectDistinctOn([boardAutomationRuns.automationId], {
      automationId: boardAutomationRuns.automationId,
      ranAt: boardAutomationRuns.ranAt,
      reason: boardAutomationRuns.skipReason,
      taskNumber: tasks.number,
    })
    .from(boardAutomationRuns)
    .leftJoin(tasks, eq(tasks.id, boardAutomationRuns.taskId))
    .where(and(ofRules, eq(boardAutomationRuns.outcome, 'skipped')))
    .orderBy(boardAutomationRuns.automationId, desc(boardAutomationRuns.ranAt));
  for (const problem of latestProblems) {
    const entry = stats.get(problem.automationId) ?? { ...noBoardRuns };
    entry.lastProblem = {
      reason: problem.reason ?? 'failed',
      taskNumber: problem.taskNumber,
      at: problem.ranAt.toISOString(),
    };
    stats.set(problem.automationId, entry);
  }
  return stats;
}
