// `GET /activity-log`: Configurações › Log de atividades (owner request 2026-12-10), what was done
// to the company, read from the permanent `events` table; it writes nothing and has no storage of
// its own (apps/api/src/activity-log/). Administrators only (`canSeeActivityLog`): everyone else
// gets 404, before the query is even read.
import { canSeeActivityLog } from '@rr/db';
import { activityLogQuery, activityLogResponse, AppError } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { readActivityLog } from '../activity-log/read-activity-log.js';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';

export const activityLogRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes first: no login → 401, not an administrator → 404, whatever the query.
  app.addHook('preValidation', async (request) => {
    const actor = requireActor(request);
    if (!(await canSeeActivityLog(db, actor))) throw new AppError('not_found', 404);
  });

  app.get(
    '/activity-log',
    {
      schema: {
        querystring: activityLogQuery,
        response: {
          200: activityLogResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      return readActivityLog(db, actor.companyId, request.query);
    },
  );
};
