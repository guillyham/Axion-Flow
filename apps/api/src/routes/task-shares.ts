// Compartilhar: `POST /tasks/:number/shares` sends the task to people, `GET
// /tasks/:number/share-people` lists who may get it (and who sees it now), `POST
// /tasks/:number/shares/opened` ends the glow of its tab for the person who got it. The rules are
// in commands/task-shares.ts; who sees what, in visibility.ts.
import { actorsWhoSeeTask, taskShares, tasks, users, visibleTasks, type Db } from '@rr/db';
import {
  AppError,
  shareTaskBody,
  shareTaskResponse,
  sharePeopleResponse,
  taskNumberParams,
  type Actor,
  type SharedTabResponse,
} from '@rr/shared';
import { aliasedTable, and, asc, desc, eq, isNull, ne } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { markShareOpened, shareTask } from '../commands/task-shares.js';
import { visibleTaskByNumber } from '../commands/tasks.js';
import { userActor } from '../commands/users.js';
import { errorResponse } from '../http/errors.js';

/**
 * Every active person of the company but the asker, by name, with whether each sees the task now.
 * Only a person who is not a guest asks (a guest sees no other people): anyone else gets 404.
 */
async function sharePeople(db: Db, actor: Actor, taskId: string) {
  if (actor.kind !== 'user' || actor.userId === null || actor.role === 'guest') {
    throw new AppError('not_found', 404);
  }
  const people = await db
    .select({ id: users.id, name: users.name, companyId: users.companyId, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.companyId, actor.companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
        ne(users.id, actor.userId),
      ),
    )
    .orderBy(asc(users.name), asc(users.id));
  const actors = people.map((person) => userActor(person));
  const seeing = await actorsWhoSeeTask(db, actors, taskId);
  return people.map((person, index) => ({
    id: person.id,
    name: person.name,
    seesTask: seeing.has(actors[index]!),
  }));
}

/**
 * The tasks shared with the person that they have not opened yet and still see, whether or not
 * their stored tabs hold them (a window may have saved over the tab): one per task, newest share
 * first, with its sender and note. The web app shows each as a glowing tab.
 */
export async function unopenedSharedTabs(db: Db, actor: Actor): Promise<SharedTabResponse[]> {
  if (actor.kind !== 'user' || actor.userId === null) return [];
  const sender = aliasedTable(users, 'sender');
  const rows = await db
    .select({
      taskNumber: tasks.number,
      senderId: sender.id,
      senderName: sender.name,
      note: taskShares.note,
      sharedAt: taskShares.sharedAt,
    })
    .from(taskShares)
    .innerJoin(tasks, eq(tasks.id, taskShares.taskId))
    .leftJoin(sender, eq(sender.id, taskShares.sharedByUserId))
    .where(
      and(
        eq(taskShares.sharedWithUserId, actor.userId),
        isNull(taskShares.openedAt),
        // A task they no longer see (taken off its followers, say) is no tab of theirs.
        visibleTasks(db, actor),
      ),
    )
    .orderBy(desc(taskShares.sharedAt), desc(taskShares.id));
  const newestPerTask = new Map<number, SharedTabResponse>();
  for (const row of rows) {
    if (newestPerTask.has(row.taskNumber)) continue;
    newestPerTask.set(row.taskNumber, {
      taskNumber: row.taskNumber,
      sharedBy:
        row.senderId === null || row.senderName === null
          ? null
          : { id: row.senderId, name: row.senderName },
      note: row.note,
      sharedAt: row.sharedAt.toISOString(),
    });
  }
  return [...newestPerTask.values()];
}

export const taskShareRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // 404 for a task the asker cannot see, and for a guest.
  app.get(
    '/tasks/:number/share-people',
    {
      schema: {
        params: taskNumberParams,
        response: { 200: sharePeopleResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);
      return { items: await sharePeople(db, actor, task.id) };
    },
  );

  // Shares the task. 409 `needs_followers` names who cannot see it, until the sender agrees they
  // become followers (`addAsFollowers`); 422 `invalid_share_person` for anyone who cannot get it;
  // 403 for a guest, or for someone who sees the task only as its follower adding followers.
  app.post(
    '/tasks/:number/shares',
    {
      schema: {
        params: taskNumberParams,
        body: shareTaskBody,
        response: {
          200: shareTaskResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, shareTask, {
        ...request.body,
        number: request.params.number,
      });
      return result;
    },
  );

  // The person opened (or closed) the tab of a task shared with them. 204 also when nothing was
  // waiting; 404 for a task they cannot see.
  app.post(
    '/tasks/:number/shares/opened',
    {
      schema: {
        params: taskNumberParams,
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
      await executeCommand(db, { actor, now: now() }, markShareOpened, {
        number: request.params.number,
      });
      return reply.code(204).send(null);
    },
  );
};
