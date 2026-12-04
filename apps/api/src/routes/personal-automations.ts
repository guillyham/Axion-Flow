// The signed-in person's automation builder; no endpoint accepts another owner's user id.
import {
  idParams,
  personalAutomationBody,
  personalAutomationListResponse,
  personalAutomationResponse,
  personalAutomationSimulateBody,
  personalAutomationSimulateResponse,
  type Actor,
  type PersonalAutomationResponse,
} from '@rr/shared';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  createPersonalAutomation,
  updatePersonalAutomation,
  deletePersonalAutomation,
  readPersonalAutomations,
} from '../commands/personal-automations.js';
import {
  personalAutomationOwner,
  type StoredPersonalAutomation,
} from '../commands/personal-automation-records.js';
import { simulatePersonalAutomation } from '../commands/personal-automation-simulate.js';
import { noRuns, readAutomationStats } from '../commands/personal-automation-stats.js';
import type { Db } from '@rr/db';
import { errorResponse } from '../http/errors.js';

const errors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  422: errorResponse,
};
/** The rules as the builder shows them: with their run stats, without the owner's id. */
async function withStats(
  db: Db,
  actor: Actor,
  now: Date,
  rules: StoredPersonalAutomation[],
): Promise<PersonalAutomationResponse[]> {
  const stats = await readAutomationStats(
    db,
    actor.companyId,
    rules.map((rule) => rule.id),
    now,
  );
  return rules.map(({ userId: _owner, ...rule }) => ({
    ...rule,
    stats: stats.get(rule.id) ?? noRuns,
  }));
}

async function oneWithStats(
  db: Db,
  actor: Actor,
  now: Date,
  rule: StoredPersonalAutomation,
): Promise<PersonalAutomationResponse> {
  const [shown] = await withStats(db, actor, now, [rule]);
  return shown!;
}

export const personalAutomationRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, now },
) => {
  app.addHook('preValidation', async (request) => {
    personalAutomationOwner(requireActor(request));
  });
  app.get(
    '/me/automations',
    { schema: { response: { 200: personalAutomationListResponse, ...errors } } },
    async (request) => {
      const actor = requireActor(request);
      const rules = await db.transaction((tx) =>
        readPersonalAutomations(tx, actor, undefined, true),
      );
      return { items: await withStats(db, actor, now(), rules) };
    },
  );
  app.post(
    '/me/automations',
    {
      schema: {
        body: personalAutomationBody,
        response: { 201: personalAutomationResponse, ...errors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(
        db,
        { actor, now: now() },
        createPersonalAutomation,
        request.body,
      );
      return reply.code(201).send(await oneWithStats(db, actor, now(), result));
    },
  );
  app.put(
    '/me/automations/:id',
    {
      schema: {
        params: idParams,
        body: personalAutomationBody,
        response: { 200: personalAutomationResponse, ...errors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updatePersonalAutomation, {
        ...request.body,
        id: request.params.id,
      });
      return oneWithStats(db, actor, now(), result);
    },
  );
  app.post(
    '/me/automations/simulate',
    {
      schema: {
        body: personalAutomationSimulateBody,
        response: { 200: personalAutomationSimulateResponse, ...errors },
      },
    },
    async (request) =>
      simulatePersonalAutomation(
        db,
        requireActor(request),
        now(),
        request.body.rule,
        request.body.taskNumber,
      ),
  );
  app.delete(
    '/me/automations/:id',
    {
      schema: { params: idParams, response: { 200: z.object({ ok: z.literal(true) }), ...errors } },
    },
    async (request) => {
      await executeCommand(
        db,
        { actor: requireActor(request), now: now() },
        deletePersonalAutomation,
        request.params,
      );
      return { ok: true as const };
    },
  );
};
