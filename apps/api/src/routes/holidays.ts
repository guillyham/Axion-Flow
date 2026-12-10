// Company calendar or the effective calendar of a visible person. The company calendar needs
// Horários e calendário; a person's also Editar pessoas reaching them.
import { assertCanSee } from '@rr/db';
import {
  createHolidayBody,
  updateHolidayBody,
  holidayListQuery,
  holidayListResponse,
  holidayResponse,
  idParams,
  holidayLocationQuery,
  holidayLocationResponse,
  holidayLookupQuery,
  holidayLookupResponse,
  importHolidaysBody,
  importHolidaysResponse,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  addHoliday,
  updateHoliday,
  removeHoliday,
  readHolidays,
  importHolidays,
} from '../commands/holidays.js';
import { createHolidayLookup } from '../holidays/lookup.js';
import { errorResponse } from '../http/errors.js';
const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  503: errorResponse,
};
export const holidayRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  const lookup = createHolidayLookup();
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/holidays/locations',
    {
      schema: {
        querystring: holidayLocationQuery,
        response: { 200: holidayLocationResponse, ...errors },
      },
    },
    async (request) => ({
      items: await lookup.locations(request.query.state, request.query.search),
    }),
  );
  app.get(
    '/holidays/lookup',
    {
      schema: {
        querystring: holidayLookupQuery,
        response: { 200: holidayLookupResponse, ...errors },
      },
    },
    async (request) => lookup.holidays(request.query),
  );
  app.post(
    '/holidays/import',
    { schema: { body: importHolidaysBody, response: { 200: importHolidaysResponse, ...errors } } },
    async (request) =>
      (
        await executeCommand(
          db,
          { actor: requireActor(request), now: now() },
          importHolidays,
          request.body,
        )
      ).result,
  );
  app.get(
    '/holidays',
    {
      schema: { querystring: holidayListQuery, response: { 200: holidayListResponse, ...errors } },
    },
    async (request) => {
      const actor = requireActor(request);
      if (request.query.userId) await assertCanSee('user', db, actor, request.query.userId);
      return { items: await readHolidays(db, actor.companyId, request.query.userId) };
    },
  );
  app.post(
    '/holidays',
    { schema: { body: createHolidayBody, response: { 201: holidayResponse, ...errors } } },
    async (request, reply) => {
      const { result } = await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        addHoliday,
        request.body,
      );
      return reply.code(201).send(result);
    },
  );
  app.patch(
    '/holidays/:id',
    {
      schema: {
        params: idParams,
        body: updateHolidayBody,
        response: { 200: holidayResponse, ...errors },
      },
    },
    async (request) => {
      const { result } = await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        updateHoliday,
        { id: request.params.id, changes: request.body },
      );
      return result;
    },
  );
  app.delete(
    '/holidays/:id',
    { schema: { params: idParams, response: { 204: z.null(), ...errors } } },
    async (request, reply) => {
      await executeCommand(db, { actor: requireActor(request), now: now() }, removeHoliday, {
        id: request.params.id,
      });
      reply.code(204);
    },
  );
};
