// The signed-in person's saved day explanations, without exposing another person's notes.
import { timeDayJustifications, visibleTimeJustificationUserId } from '@rr/db';
import {
  AppError,
  dayJustificationBody,
  dayJustificationListResponse,
  dayJustificationQuery,
  dayJustificationResponse,
} from '@rr/shared';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { justifyDay } from '../commands/time-justifications.js';
import { errorResponse } from '../http/errors.js';

const errors = { 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse };

export const timeJustificationRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, now },
) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.post(
    '/me/time-justifications',
    {
      schema: {
        body: dayJustificationBody,
        response: { 200: dayJustificationResponse, ...errors },
      },
    },
    async (request) => {
      const { result } = await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        justifyDay,
        request.body,
      );
      return result;
    },
  );
  app.get(
    '/me/time-justifications',
    {
      schema: {
        querystring: dayJustificationQuery,
        response: { 200: dayJustificationListResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const userId = visibleTimeJustificationUserId(actor);
      if (!userId) throw new AppError('forbidden', 403);
      const items = await db
        .select({
          workedOn: timeDayJustifications.workedOn,
          reason: timeDayJustifications.reason,
          details: timeDayJustifications.details,
        })
        .from(timeDayJustifications)
        .where(
          and(
            eq(timeDayJustifications.companyId, actor.companyId),
            eq(timeDayJustifications.userId, userId),
            gte(timeDayJustifications.workedOn, request.query.from),
            lte(timeDayJustifications.workedOn, request.query.to),
          ),
        )
        .orderBy(asc(timeDayJustifications.workedOn));
      return { items };
    },
  );
};
