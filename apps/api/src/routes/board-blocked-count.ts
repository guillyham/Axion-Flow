// Count missing column requirements on visible open tasks only, across all pages, once per task.
import { assertCanSee, boardColumnRules, boardStages, tasks, visibleTasks, type Db } from '@rr/db';
import { idParams, type Actor } from '@rr/shared';
import { and, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { ruleAppliesToTask, ruleIsUnmet } from '../commands/column-rule-conditions.js';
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
};
