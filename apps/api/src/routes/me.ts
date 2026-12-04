import {
  boardFavourites,
  boards,
  canSeeBoard,
  personalTaskPriorities,
  tasks,
  visibleBoardIds,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  boardFavouritesResponse,
  myTaskPrioritiesBody,
  myTaskPrioritiesResponse,
  updatePreferencesBody,
  userPreferencesSchema,
  type Actor,
  type UserPreferences,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor, requireUser } from '../auth/plugin.js';
import { favouriteBoard, unfavouriteBoard } from '../commands/board-favourites.js';
import { executeCommand } from '../commands/bus.js';
import { setMyTaskPriorities } from '../commands/task-priorities.js';
import { updatePreferences } from '../commands/users.js';
import { errorResponse } from '../http/errors.js';

/** The settings as the person gets them back: `userPreferencesSchema`, every field present. */
export const preferencesResponse = userPreferencesSchema.required();

/**
 * The settings without what the actor can no longer see (spec: a deleted or hidden task never
 * leaves a tab that 404s): `boardId` becomes null and such task tabs drop out, order kept.
 * The stored value is left as it is.
 */
export async function visiblePreferences(
  db: Db,
  actor: Actor,
  preferences: UserPreferences,
): Promise<UserPreferences> {
  const boardId =
    preferences.boardId !== null && (await canSeeBoard(db, actor, preferences.boardId))
      ? preferences.boardId
      : null;
  let taskTabs: number[] = [];
  if (preferences.taskTabs.length > 0) {
    const rows = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(
        and(
          eq(tasks.companyId, actor.companyId),
          inArray(tasks.number, preferences.taskTabs),
          visibleTasks(db, actor),
        ),
      );
    const visible = new Set(rows.map((row) => row.number));
    taskTabs = preferences.taskTabs.filter((number) => visible.has(number));
  }
  return { ...preferences, boardId, taskTabs };
}

/**
 * The person's own order of their tasks, task numbers most important first, without the tasks they
 * no longer see (their rows stay, like a board tab in the preferences). Empty for an actor that is
 * not a person.
 */
async function visibleTaskPriorities(db: Db, actor: Actor): Promise<number[]> {
  if (actor.kind !== 'user' || actor.userId === null) return [];
  const rows = await db
    .select({ number: tasks.number })
    .from(personalTaskPriorities)
    .innerJoin(tasks, eq(tasks.id, personalTaskPriorities.taskId))
    .where(and(eq(personalTaskPriorities.userId, actor.userId), visibleTasks(db, actor)))
    .orderBy(asc(personalTaskPriorities.position));
  return rows.map((row) => row.number);
}

export const meRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The person's own settings. Send any of the fields; the answer is the whole stored value,
  // as `GET /auth/me` shows it. A board the person cannot see → 404.
  app.patch(
    '/me/preferences',
    {
      schema: {
        body: updatePreferencesBody,
        response: {
          200: preferencesResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireUser(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updatePreferences, {
        changes: request.body,
      });
      return visiblePreferences(db, actor, result);
    },
  );

  // Favourite boards (★ in the board switcher), each person's own. Boards the person no longer
  // sees drop out of the list (their rows stay, like a board tab in the preferences).
  app.get(
    '/me/board-favourites',
    { schema: { response: { 200: boardFavouritesResponse, 401: errorResponse } } },
    async (request) => {
      const actor = requireActor(request);
      if (actor.kind !== 'user' || actor.userId === null) return { boardIds: [] };
      const rows = await db
        .select({ boardId: boardFavourites.boardId })
        .from(boardFavourites)
        .innerJoin(boards, eq(boards.id, boardFavourites.boardId))
        .where(
          and(
            eq(boardFavourites.userId, actor.userId),
            inArray(boardFavourites.boardId, visibleBoardIds(db, actor)),
          ),
        )
        .orderBy(asc(boards.name), asc(boards.id));
      return { boardIds: rows.map((row) => row.boardId) };
    },
  );

  const favouriteParams = z.object({ boardId: z.string() });
  const favouriteReplies = {
    204: z.null().describe('No content'),
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
  };

  // Stars a board; starring a starred board is fine. A board the person cannot see → 404.
  app.put(
    '/me/board-favourites/:boardId',
    { schema: { params: favouriteParams, response: favouriteReplies } },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, favouriteBoard, request.params);
      reply.code(204);
    },
  );

  // Takes the star off; a board that had none is fine. Works for a board the person no longer
  // sees; a board id that is not of their company → 404.
  app.delete(
    '/me/board-favourites/:boardId',
    { schema: { params: favouriteParams, response: favouriteReplies } },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, unfavouriteBoard, request.params);
      reply.code(204);
    },
  );

  // Eu › Tarefas para mim › Por prioridade: the person's own order of their tasks (Runrun.it's
  // priority list). Always the person's own; nobody reads or sets someone else's.
  app.get(
    '/me/task-priorities',
    { schema: { response: { 200: myTaskPrioritiesResponse, 401: errorResponse } } },
    async (request) => {
      const actor = requireActor(request);
      return { taskNumbers: await visibleTaskPriorities(db, actor) };
    },
  );

  // Replaces the whole order. Tasks the person cannot see are dropped; the answer is the order as
  // stored. At most MAX_TASK_PRIORITIES numbers, no repeats.
  app.put(
    '/me/task-priorities',
    {
      schema: {
        body: myTaskPrioritiesBody,
        response: {
          200: myTaskPrioritiesResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        setMyTaskPriorities,
        request.body,
      );
      return result;
    },
  );
};
