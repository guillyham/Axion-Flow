// A project read, with the same visibility and filters as its task table; no report permission.
import { idParams, projectTaskExportBody } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { companyTimeZone } from '../commands/timers.js';
import { exportProjectTasks } from '../projects/export-tasks.js';
import { errorResponse } from '../http/errors.js';

export const projectTaskExportRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, now },
) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.post(
    '/projects/:id/tasks/export',
    {
      schema: {
        params: idParams,
        body: projectTaskExportBody,
        response: {
          200: z.any().describe('XLSX file bytes'),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const stream = await exportProjectTasks(
        db,
        actor,
        request.params.id,
        request.body,
        await companyTimeZone(db, actor.companyId),
        now(),
      );
      return reply
        .header(
          'content-disposition',
          `attachment; filename="tarefas-projeto-${request.params.id}.xlsx"`,
        )
        .header('cache-control', 'private, no-store')
        .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .send(stream);
    },
  );
};
