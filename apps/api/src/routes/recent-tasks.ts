// Tarefas recentes: `POST /tasks/:number/opened` records that the person opened a task,
// `GET /me/recent-tasks` lists their last ones and `DELETE /me/recent-tasks` empties the list.
// Always the person's own: there is no way to read anyone else's, administrators included. The
// rules, and why these are not commands, are in recent-tasks/recent-tasks.ts.
import { recentTasksResponse, taskNumberParams } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import { clearRecentTasks, recentTasksOf, recordTaskOpened } from '../recent-tasks/recent-tasks.js';

const noContent = z.null().describe('No content');

export const recentTaskRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // 204 whatever happened: a task the person cannot see, a number of no task, and a failure to
  // record all answer the same, so the answer tells nothing and the opening never fails.
  app.post(
    '/tasks/:number/opened',
    {
      schema: {
        params: taskNumberParams,
        response: { 204: noContent, 401: errorResponse, 403: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await recordTaskOpened(db, actor, request.params.number, now(), request.log);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/me/recent-tasks',
    { schema: { response: { 200: recentTasksResponse, 401: errorResponse } } },
    async (request) => {
      const actor = requireActor(request);
      return { items: await recentTasksOf(db, actor) };
    },
  );

  // "Limpar tudo".
  app.delete(
    '/me/recent-tasks',
    { schema: { response: { 204: noContent, 401: errorResponse, 403: errorResponse } } },
    async (request, reply) => {
      const actor = requireActor(request);
      await clearRecentTasks(db, actor);
      return reply.code(204).send(null);
    },
  );
};
