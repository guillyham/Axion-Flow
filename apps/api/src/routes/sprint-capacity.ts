// Capacity reads (sprint pools; a person's sprints and current week) and audited sprint
// participation. Scope uses the shared visibility policy.
import { assertCanSee, boards } from '@rr/db';
import {
  boardCapacityResponse,
  userCapacityResponse,
  idInput,
  idParams,
  sprintParticipantCapacityBody,
  sprintParticipantCapacityResponse,
  sprintParticipantsBody,
  sprintParticipantsResponse,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import { readBoardCapacity } from '../capacity/sprint-capacity.js';
import { runningSprintBoards } from '../capacity/running-sprints.js';
import { readWeekWithSuggestions } from '../capacity/week-capacity.js';
import { executeCommand } from '../commands/bus.js';
import {
  setSprintParticipantCapacity,
  setSprintParticipants,
} from '../commands/sprint-participants.js';

/** A sprint board and one of its participants. */
const boardParticipantParams = z.object({ id: idInput, userId: idInput });

export const sprintCapacityRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/boards/:id/capacity',
    {
      schema: {
        tags: ['Sprint capacity'],
        summary: 'Sprint pool, participant allocation and visible suggestions',
        params: idParams,
        response: { 200: boardCapacityResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      const [board] = await db.select().from(boards).where(eq(boards.id, request.params.id));
      return readBoardCapacity(db, actor, board!, { now: now() });
    },
  );
  app.get(
    '/users/:id/capacity',
    {
      schema: {
        tags: ['Sprint capacity'],
        summary: 'Person’s running sprints, this week’s hours and visible assignment suggestions',
        params: idParams,
        response: { 200: userCapacityResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const userId = request.params.id.toUpperCase();
      await assertCanSee('user', db, actor, userId);
      const sprints = [];
      for (const board of await runningSprintBoards(db, actor, now())) {
        const capacity = await readBoardCapacity(db, actor, board, {
          suggestionsFor: userId,
          now: now(),
        });
        if (capacity.participants.some((person) => person.userId === userId))
          sprints.push(capacity);
      }
      // The dialog shows the week only when no sprint runs for the person, so only then suggest.
      const week = await readWeekWithSuggestions(db, actor, userId, now(), {
        suggest: sprints.length === 0,
      });
      return { userId, sprints, week };
    },
  );
  app.put(
    '/boards/:id/sprint-participants',
    {
      schema: {
        tags: ['Sprint capacity'],
        summary: 'Set sprint participants without changing board access',
        params: idParams,
        body: sprintParticipantsBody,
        response: {
          200: sprintParticipantsResponse,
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
        setSprintParticipants,
        { id: request.params.id, ...request.body },
      );
      return result;
    },
  );
  app.put(
    '/boards/:id/sprint-participants/:userId',
    {
      schema: {
        tags: ['Sprint capacity'],
        summary: "Count a sprint participant in the sprint's capacity, or keep them apart",
        params: boardParticipantParams,
        body: sprintParticipantCapacityBody,
        response: {
          200: sprintParticipantCapacityResponse,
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
        setSprintParticipantCapacity,
        { id: request.params.id, userId: request.params.userId, ...request.body },
      );
      return result;
    },
  );
};
