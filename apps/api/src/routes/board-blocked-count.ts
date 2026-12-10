// The board's "Bloqueadas": its visible open tasks that miss a column rule, across all pages.
// `blocked-task-count` counts them once per task; `blocked-tasks` names them and the rules each
// misses, so every card can show its ⚠ (owner request 2026-12-10). Both use the same check.
import { assertCanSee, boardColumnRules, boardStages, tasks, visibleTasks, type Db } from '@rr/db';
import { boardBlockedTasksResponse, idParams, type Actor } from '@rr/shared';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { ruleAppliesToTask, ruleIsUnmet } from '../commands/column-rule-conditions.js';
import { readColumnRules } from '../commands/column-rules.js';
import { errorResponse } from '../http/errors.js';

export function boardBlockedCountQuery(db: Db, actor: Actor, boardId: string) {
  const openStages = db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.boardId, boardId), ne(boardStages.timeBehaviour, 'done')));
  const isOpen = inArray(tasks.stageId, openStages);
  const missing = sql`exists(select 1 from ${boardColumnRules}
    where ${boardColumnRules.boardId}=${boardId} and ${ruleAppliesToTask()} and ${ruleIsUnmet()})`;
  return db
    .select({ count: count() })
    .from(tasks)
    .where(
      and(
        eq(tasks.boardId, boardId),
        visibleTasks(db, actor),
        isOpen,
        // Keep the expensive text check inside CASE too: finished descriptions are never inspected.
        sql`case when ${isOpen} then ${missing} else false end`,
      ),
    );
}
/** Every (task, rule) pair where a visible open task of the board misses the rule. */
export function boardBlockedTaskRulesQuery(db: Db, actor: Actor, boardId: string) {
  const openStages = db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.boardId, boardId), ne(boardStages.timeBehaviour, 'done')));
  const isOpen = inArray(tasks.stageId, openStages);
  return db
    .select({ taskId: tasks.id, ruleId: boardColumnRules.id })
    .from(tasks)
    .innerJoin(boardColumnRules, eq(boardColumnRules.boardId, boardId))
    .where(
      and(
        eq(tasks.boardId, boardId),
        visibleTasks(db, actor),
        isOpen,
        ruleAppliesToTask(),
        // As in the count: finished tasks' descriptions are never inspected.
        sql`case when ${isOpen} then ${ruleIsUnmet()} else false end`,
      ),
    )
    .orderBy(asc(tasks.id), asc(boardColumnRules.id));
}

/** The pairs as one entry per task, in the order they came. */
function groupByTask(pairs: readonly { taskId: string; ruleId: string }[]) {
  const ruleIdsByTask = new Map<string, string[]>();
  for (const { taskId, ruleId } of pairs) {
    const ruleIds = ruleIdsByTask.get(taskId) ?? [];
    ruleIds.push(ruleId);
    ruleIdsByTask.set(taskId, ruleIds);
  }
  return [...ruleIdsByTask].map(([taskId, ruleIds]) => ({ taskId, ruleIds }));
}

export const boardBlockedCountRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/boards/:id/blocked-task-count',
    {
      schema: {
        params: idParams,
        response: {
          200: z.object({ count: z.number().int().nonnegative() }),
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const boardId = request.params.id;
      await assertCanSee('board', db, actor, boardId);
      const [rule] = await db
        .select({ id: boardColumnRules.id })
        .from(boardColumnRules)
        .where(eq(boardColumnRules.boardId, boardId))
        .limit(1);
      if (!rule) return { count: 0 };
      const [result] = await boardBlockedCountQuery(db, actor, boardId);
      return result ?? { count: 0 };
    },
  );

  // As slow as the count (it reads every open task's description once per text rule), so the
  // board asks for it once, after its columns (docs/reports/2026-12-09-board-load.md).
  app.get(
    '/boards/:id/blocked-tasks',
    {
      schema: {
        params: idParams,
        response: { 200: boardBlockedTasksResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const boardId = request.params.id;
      await assertCanSee('board', db, actor, boardId);
      const rules = await readColumnRules(db, boardId);
      if (rules.length === 0) return { tasks: [], rules };
      const pairs = await boardBlockedTaskRulesQuery(db, actor, boardId);
      return { tasks: groupByTask(pairs), rules };
    },
  );
};
