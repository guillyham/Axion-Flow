// `/boards/:id/teams`: the teams a board is open to (Quadros › ⋯ › Acesso › Equipes), one tick or
// untick per request. The board's own responses list them as `teamIds` (routes/boards.ts).
import { addBoardTeamBody, addedBoardTeamResponse, boardTeamParams, idParams } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { addBoardTeam, removeBoardTeam } from '../commands/board-teams.js';
import { executeCommand } from '../commands/bus.js';
import { errorResponse } from '../http/errors.js';

export const boardTeamRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // `boards.edit_settings` at a reach that covers the board: open the board to one more team. 404
  // for a board or a team the actor cannot see; 409 if the board is already open to it; 422
  // `team_locked`.
  app.post(
    '/boards/:id/teams',
    {
      schema: {
        params: idParams,
        body: addBoardTeamBody,
        response: {
          201: addedBoardTeamResponse,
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
      const { result } = await executeCommand(db, { actor, now: now() }, addBoardTeam, {
        boardId: request.params.id,
        teamId: request.body.teamId,
      });
      return reply.code(201).send(result);
    },
  );

  // `boards.edit_settings` at a reach that covers the board: close the board to a team. 404 for a
  // board the actor cannot see, or a team it is not open to.
  app.delete(
    '/boards/:id/teams/:teamId',
    {
      schema: {
        params: boardTeamParams,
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
      await executeCommand(db, { actor, now: now() }, removeBoardTeam, {
        boardId: request.params.id,
        teamId: request.params.teamId,
      });
      reply.code(204);
    },
  );
};
