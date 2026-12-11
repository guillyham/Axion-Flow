// `GET` and `PUT /boards/:id/chain-rules`: a board's chain rules per task type (spec §22, A8),
// for the Automações screen and the new-task form (which shows the chain a rule will give).
import { assertCanSee } from '@rr/db';
import {
  chainRuleListResponse,
  idParams,
  putChainRulesBody,
  savedChainRulesResponse,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import { tasksOffTheirChainRule } from '../commands/chain-rule-updates.js';
import { readChainRules, setChainRules } from '../commands/chain-rules.js';
import { errorResponse } from '../http/errors.js';

export const chainRuleRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Everyone who sees the board, guests too: the rules are what the new-task form shows. By
  // trigger type name. 404 for a board the actor cannot see.
  app.get(
    '/boards/:id/chain-rules',
    {
      schema: {
        params: idParams,
        response: { 200: chainRuleListResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      return { items: await readChainRules(db, request.params.id) };
    },
  );

  // `boards.manage_rules` at a reach that covers the board (403 for the others who see it).
  // Replaces every rule of the board and answers them as GET does, with how many of the board's
  // tasks the worker now brings in line. 404 for a hidden board or a type that is not the company's.
  app.put(
    '/boards/:id/chain-rules',
    {
      schema: {
        params: idParams,
        body: putChainRulesBody,
        response: {
          200: savedChainRulesResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setChainRules, {
        ...request.body,
        boardId: request.params.id,
      });
      const items = await readChainRules(db, request.params.id);
      const tasksToUpdate = (await tasksOffTheirChainRule(db, request.params.id)).length;
      return { items, tasksToUpdate };
    },
  );
};
