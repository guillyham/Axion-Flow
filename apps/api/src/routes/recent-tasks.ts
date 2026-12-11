// Tarefas recentes: `POST /tasks/:number/opened` records that the person opened a task,
// `GET /me/recent-tasks` lists their last ones and `DELETE /me/recent-tasks` empties the list.
// Always the person's own: there is no way to read anyone else's, administrators included. The
// rules, and why these are not commands, are in recent-tasks/recent-tasks.ts.
import { AppError, recentTasksResponse, taskNumberParams } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import { clearRecentTasks, recentTasksOf, recordTaskOpened } from '../recent-tasks/recent-tasks.js';

const noContent = z.null().describe('No content');

export const recentTaskRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad number.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // 404 for a task the person cannot see and for a number that names no task, alike, as every
  // task route answers. A failure to record still answers 204: the opening never fails.
  app.post(
    '/tasks/:number/opened',
    {
      schema: {
        params: taskNumberParams,
        response: { 204: noContent, 401: errorResponse, 403: errorResponse, 404: errorResponse },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const outcome = await recordTaskOpened(db, actor, request.params.number, now(), request.log);
      if (outcome === 'not_found') throw new AppError('not_found', 404);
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
