// Seguidores: `/tasks/:number/followers` (who follows a task, one add or remove per request) and
// `/people/followable` (who may be offered: every active person of the company). The rules of who
// may change the list are in commands/task-followers.ts; what a follower sees, in visibility.ts.
// `PATCH /tasks/:number/followers/:userId` gives or takes one follower's "pode editar".
import { canGrantTaskEdit, taskFollowers, users, type Db } from '@rr/db';
import {
  addTaskFollowerBody,
  followablePeopleResponse,
  setTaskFollowerEditBody,
  taskFollowerParams,
  taskFollowerResponse,
  taskFollowersResponse,
  taskNumberParams,
  type Actor,
} from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  addTaskFollower,
  removeTaskFollower,
  setTaskFollowerEdit,
  type TaskFollowerRow,
} from '../commands/task-followers.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';

/** The people following the task, oldest follow first. */
async function followersOf(db: Db, taskId: string) {
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      followedAt: taskFollowers.createdAt,
      canEdit: taskFollowers.canEdit,
    })
    .from(taskFollowers)
    .innerJoin(users, eq(users.id, taskFollowers.userId))
    .where(eq(taskFollowers.taskId, taskId))
    .orderBy(asc(taskFollowers.createdAt), asc(users.name));
  return rows.map(followerResponse);
}

function followerResponse(row: TaskFollowerRow) {
  return { ...row, followedAt: row.followedAt.toISOString() };
}

/**
 * Who may be offered as a follower: every active person of the company, by name. A guest, who
 * sees no other person (visibility.ts), is offered only itself.
 */
async function followablePeople(db: Db, actor: Actor) {
  const onlySelf = actor.role === 'guest' && actor.userId !== null;
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      and(
        eq(users.companyId, actor.companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
        onlySelf ? eq(users.id, actor.userId!) : undefined,
      ),
    )
    .orderBy(asc(users.name), asc(users.id));
}

export const taskFollowerRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Whoever sees the task, its followers included. 404 for a task the actor cannot see.
  app.get(
    '/tasks/:number/followers',
    {
      schema: {
        params: taskNumberParams,
        response: { 200: taskFollowersResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      return {
        items: await followersOf(db, task.id),
        canGrantEdit: await canGrantTaskEdit(db, actor, task.id),
      };
    },
  );

  // Starts someone following the task. 409 if they already do; 422 `invalid_follower` for anyone
  // not an active person of the company; 403 `follower_only` for someone who sees the task only
  // as its follower.
  app.post(
    '/tasks/:number/followers',
    {
      schema: {
        params: taskNumberParams,
        body: addTaskFollowerBody,
        response: {
          201: taskFollowerResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, addTaskFollower, {
        number: request.params.number,
        userId: request.body.userId,
      });
      return reply.code(201).send(followerResponse(result));
    },
  );

  // Gives or takes one follower's "pode editar". 403 for someone who is not the task's owner (its
  // creator, its board's admins, company admins); 404 for a task the actor cannot see, or someone
  // not following it.
  app.patch(
    '/tasks/:number/followers/:userId',
    {
      schema: {
        params: taskFollowerParams,
        body: setTaskFollowerEditBody,
        response: {
          200: taskFollowerResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, setTaskFollowerEdit, {
        number: request.params.number,
        userId: request.params.userId,
        canEdit: request.body.canEdit,
      });
      return followerResponse(result);
    },
  );

  // Stops someone following the task: anyone may stop themself; taking someone else off needs
  // the task's board (403 `follower_only`). 404 for someone not following it.
  app.delete(
    '/tasks/:number/followers/:userId',
    {
      schema: {
        params: taskFollowerParams,
        response: {
          204: z.null().describe('No content'),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, removeTaskFollower, {
        number: request.params.number,
        userId: request.params.userId,
      });
      reply.code(204);
    },
  );

  app.get(
    '/people/followable',
    { schema: { response: { 200: followablePeopleResponse, 401: errorResponse } } },
    async (request) => {
      const actor = requireActor(request);
      return { items: await followablePeople(db, actor) };
    },
  );
};
