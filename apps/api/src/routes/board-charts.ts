// `GET /boards/:id/charts`: the board's sprint charts (spec §16), for the board's "Gráficos do
// sprint" dialog. Computed from the `events` history on each request (apps/api/src/charts/).
// Anyone who can see the board sees its charts; for anyone else the board does not exist (404).
import { assertCanSee } from '@rr/db';
import { boardChartsResponse, idParams } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { boardCharts } from '../charts/board-charts.js';
import { errorResponse } from '../http/errors.js';

export const boardChartRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad id.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.get(
    '/boards/:id/charts',
    {
      schema: {
        params: idParams,
        response: {
          200: boardChartsResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      return boardCharts(db, actor.companyId, request.params.id, now());
    },
  );
};
