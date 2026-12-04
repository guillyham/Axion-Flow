// Organizar coluna (POST /stages/:id/organize): puts a column's tasks in the order the person
// chose. The order itself is the person's choice, kept by the web app; see stage-organize.ts in
// commands for how the tasks move.
import { organizeStageBody, organizeStageResponse } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { organizeStage } from '../commands/stage-organize.js';
import { errorResponse } from '../http/errors.js';

export const stageOrganizeRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, now, guards },
) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  // Whoever may move tasks on the board. 404 for a stage the actor does not see; a move a board
  // rule refuses stops the whole request, so the column is never left half organized.
  app.post(
    '/stages/:id/organize',
    {
      schema: {
        params: z.object({ id: z.string().min(1) }),
        body: organizeStageBody,
        response: {
          200: organizeStageResponse,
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
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        organizeStage,
        { stageId: request.params.id, order: request.body.order },
        guards,
      );
      return result;
    },
  );
};
