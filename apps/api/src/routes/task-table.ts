// Empresa › Tarefas: every task the person can see, as one numbered, sortable table
// (company-lists/task-table.ts). A guest sees the tasks of its boards, without their projects and
// clients, which it cannot see.
import { canSeeClientsAndProjects } from '@rr/db';
import { taskTablePage, taskTableQuery } from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { companyTimeZone } from '../commands/timers.js';
import { taskTable } from '../company-lists/task-table.js';
import { errorResponse } from '../http/errors.js';

export const taskTableRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.get(
    '/tasks/table',
    {
      schema: {
        querystring: taskTableQuery,
        response: { 200: taskTablePage, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const timeZone = await companyTimeZone(db, actor.companyId);
      const page = await taskTable(db, actor, request.query, timeZone, now());
      if (await canSeeClientsAndProjects(db, actor)) return page;
      const items = page.items.map((row) => ({ ...row, project: null, client: null }));
      return { ...page, items };
    },
  );
};
