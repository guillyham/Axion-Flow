// Reopening destinations share the move command's visibility, membership and effective lock rules.
import { boards, boardMembers, boardStages, boardTeams, teams, visibleBoardIds } from '@rr/db';
import { taskNumberParams, taskReopenOptionsResponse } from '@rr/shared';
import { and, asc, eq, inArray, ne, notInArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { assertCanReopenTask, actorCan } from '../commands/permissions.js';
import {
  assertCanWriteTask,
  assertSeesBoardOfTask,
  visibleTaskByNumber,
} from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';

export const taskReopenRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/tasks/:number/reopen-options',
    {
      schema: {
        params: taskNumberParams,
        response: {
          200: taskReopenOptionsResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      await assertCanWriteTask(db, actor, task);
      await assertSeesBoardOfTask(db, actor, task.id);
      await assertCanReopenTask(db, actor, task.id);
      const lockedByTeam = db
        .select({ boardId: boardTeams.boardId })
        .from(boardTeams)
        .innerJoin(teams, eq(teams.id, boardTeams.teamId))
        .where(eq(teams.isLocked, true));
      const [source] = await db
        .select({ isLocked: boards.isLocked })
        .from(boards)
        .where(eq(boards.id, task.boardId));
      const sourceTeams = await lockedByTeam;
      const requiresBoardChange =
        source!.isLocked || sourceTeams.some((row) => row.boardId === task.boardId);
      const outside = await actorCan(db, actor, 'tasks.move_outside_membership');
      const destinations = await db
        .select({ id: boards.id, name: boards.name })
        .from(boards)
        .where(
          and(
            inArray(boards.id, visibleBoardIds(db, actor)),
            eq(boards.isLocked, false),
            notInArray(boards.id, lockedByTeam),
            outside
              ? undefined
              : inArray(
                  boards.id,
                  db
                    .select({ boardId: boardMembers.boardId })
                    .from(boardMembers)
                    .where(eq(boardMembers.userId, actor.userId ?? '')),
                ),
          ),
        )
        .orderBy(asc(boards.name));
      const stages = destinations.length
        ? await db
            .select({ id: boardStages.id, name: boardStages.name, boardId: boardStages.boardId })
            .from(boardStages)
            .where(
              and(
                inArray(
                  boardStages.boardId,
                  destinations.map((board) => board.id),
                ),
                ne(boardStages.timeBehaviour, 'done'),
              ),
            )
            .orderBy(asc(boardStages.position))
        : [];
      return {
        requiresBoardChange,
        boards: destinations
          .map((board) => ({
            ...board,
            stages: stages.filter((stage) => stage.boardId === board.id),
          }))
          .filter((board) => board.stages.length > 0),
      };
    },
  );
};
