// Settings modal's team task types. Reads use team visibility; writes use lists.teams.
import { assertCanSee, teamTaskTypes } from '@rr/db';
import { idParams, teamTaskTypesBody, teamTaskTypesResponse } from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { setTeamTaskTypes } from '../commands/team-task-types.js';
import { errorResponse } from '../http/errors.js';
export const teamTaskTypesRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/teams/:id/task-types',
    {
      schema: {
        tags: ['Sprint capacity'],
        params: idParams,
        response: { 200: teamTaskTypesResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      await assertCanSee('team', db, requireActor(request), request.params.id);
      const rows = await db
        .select({ id: teamTaskTypes.taskTypeId })
        .from(teamTaskTypes)
        .where(eq(teamTaskTypes.teamId, request.params.id));
      return { taskTypeIds: rows.map((row) => row.id) };
    },
  );
  app.put(
    '/teams/:id/task-types',
    {
      schema: {
        tags: ['Sprint capacity'],
        summary: 'Set team task types (lists.teams permission)',
        params: idParams,
        body: teamTaskTypesBody,
        response: {
          200: teamTaskTypesResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const { result } = await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        setTeamTaskTypes,
        { id: request.params.id, ...request.body },
      );
      return result;
    },
  );
};
