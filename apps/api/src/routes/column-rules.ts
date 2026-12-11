// Regras de colunas (user request 2026-11-29): a board's column rules, read by everyone who sees
// the board and changed one at a time by its admins, and "Copiar de outro quadro…", which brings
// another board's chain and column rules in. The move commands enforce the rules
// (commands/column-rules.ts).
import { assertCanSee } from '@rr/db';
import {
  automationCopyReport,
  columnRuleBody,
  columnRuleListResponse,
  copyAutomationsBody,
  idParams,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { copyBoardAutomations } from '../commands/automation-copy.js';
import { executeCommand } from '../commands/bus.js';
import {
  createColumnRule,
  deleteColumnRule,
  readColumnRules,
  updateColumnRule,
} from '../commands/column-rules.js';
import { errorResponse } from '../http/errors.js';

const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
};

export const columnRuleRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Everyone who sees the board, guests too: a refused move names the rule, and the card can say
  // why. In column order. 404 for a board the actor cannot see.
  app.get(
    '/boards/:id/column-rules',
    {
      schema: {
        params: idParams,
        response: { 200: columnRuleListResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      return { items: await readColumnRules(db, request.params.id) };
    },
  );

  // `boards.manage_rules` at a reach that covers the board (403 for the others who see it). Answers
  // every rule of the board, as GET does. 404 for a hidden board or a type that is not the
  // company's; 400 for a column of another board.
  app.post(
    '/boards/:id/column-rules',
    {
      schema: {
        params: idParams,
        body: columnRuleBody,
        response: { 201: columnRuleListResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, createColumnRule, {
        ...request.body,
        boardId: request.params.id,
      });
      return reply.code(201).send({ items: await readColumnRules(db, request.params.id) });
    },
  );

  // The whole rule again (the edit form sends all of it). Same answers as POST.
  app.put(
    '/column-rules/:id',
    {
      schema: {
        params: idParams,
        body: columnRuleBody,
        response: { 200: columnRuleListResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateColumnRule, {
        ...request.body,
        ruleId: request.params.id,
      });
      return { items: await readColumnRules(db, result.boardId) };
    },
  );

  app.delete(
    '/column-rules/:id',
    {
      schema: {
        params: idParams,
        response: { 200: columnRuleListResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, deleteColumnRule, {
        ruleId: request.params.id,
      });
      return { items: await readColumnRules(db, result.boardId) };
    },
  );

  // "Copiar de outro quadro…": `boards.manage_rules` on this board; 404 for a board the actor
  // cannot see. Answers what was copied and what was left out.
  app.post(
    '/boards/:id/automations/copy',
    {
      schema: {
        params: idParams,
        body: copyAutomationsBody,
        response: { 200: automationCopyReport, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, copyBoardAutomations, {
        ...request.body,
        boardId: request.params.id,
      });
      return result;
    },
  );
};
