// A person's work schedule and time off (Configurações › Usuários, user request 2026-11-29).
// Whoever sees the person reads them (time reports and Eu will too: hours expected per weekday,
// days off); writing needs `people.edit` reaching the person or Horários e calendário
// (commands/work-schedules.ts). Someone the actor cannot see → 404.
import { assertCanSee, userTimeOff } from '@rr/db';
import {
  idParams,
  setWorkScheduleBody,
  timeOffBody,
  timeOffListResponse,
  timeOffParams,
  timeOffResponse,
  updateTimeOffBody,
  workScheduleResponse,
} from '@rr/shared';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  addTimeOff,
  readWorkSchedule,
  removeTimeOff,
  setWorkSchedule,
  updateTimeOff,
} from '../commands/work-schedules.js';
import { errorResponse } from '../http/errors.js';

const readErrors = { 401: errorResponse, 404: errorResponse };
const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
};

export const workScheduleRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The week, Monday first; `isDefault` when it was never set (8 hours Monday to Friday).
  app.get(
    '/users/:id/work-schedule',
    { schema: { params: idParams, response: { 200: workScheduleResponse, ...readErrors } } },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('user', db, actor, request.params.id);
      return readWorkSchedule(db, request.params.id);
    },
  );

  // The whole week at once: Carga horária, Turno and Intervalo de almoço of each weekday.
  app.put(
    '/users/:id/work-schedule',
    {
      schema: {
        params: idParams,
        body: setWorkScheduleBody,
        response: { 200: workScheduleResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, setWorkSchedule, {
        userId: request.params.id,
        week: request.body,
      });
      return result;
    },
  );

  // Férias / folgas, past ones too (they are history), latest first.
  app.get(
    '/users/:id/time-off',
    { schema: { params: idParams, response: { 200: timeOffListResponse, ...readErrors } } },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('user', db, actor, request.params.id);
      const rows = await db
        .select({
          id: userTimeOff.id,
          startsOn: userTimeOff.startsOn,
          endsOn: userTimeOff.endsOn,
          note: userTimeOff.note,
        })
        .from(userTimeOff)
        .where(eq(userTimeOff.userId, request.params.id))
        .orderBy(desc(userTimeOff.startsOn), desc(userTimeOff.id));
      return { items: rows };
    },
  );

  app.post(
    '/users/:id/time-off',
    {
      schema: {
        params: idParams,
        body: timeOffBody,
        response: { 201: timeOffResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, addTimeOff, {
        userId: request.params.id,
        period: request.body,
      });
      return reply.code(201).send(result);
    },
  );

  app.patch(
    '/users/:id/time-off/:timeOffId',
    {
      schema: {
        params: timeOffParams,
        body: updateTimeOffBody,
        response: { 200: timeOffResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateTimeOff, {
        userId: request.params.id,
        timeOffId: request.params.timeOffId,
        changes: request.body,
      });
      return result;
    },
  );

  app.delete(
    '/users/:id/time-off/:timeOffId',
    {
      schema: {
        params: timeOffParams,
        response: { 204: z.null().describe('No content'), ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, removeTimeOff, {
        userId: request.params.id,
        timeOffId: request.params.timeOffId,
      });
      reply.code(204);
    },
  );
};
