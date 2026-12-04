// `GET /search?q=…`: "Buscar em tudo", the top bar's global search. Tasks by number, title and
// description, plus small groups of boards, projects, clients and people by name. Only what the
// actor can see (visibility.ts): something hidden is never shown, not even as a count.
import {
  parseSearchQuery,
  searchQuery,
  searchResponse,
  pageOf,
  pageQuery,
  searchTaskResponse,
  SEARCH_TASK_LIMIT,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import { searchByName } from '../search/name-search.js';

export const searchRoutes: FastifyPluginAsyncZod<RouteDeps> = async (
  app,
  { db, taskSearchSignal },
) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.get(
    '/search/tasks',
    {
      schema: {
        tags: ['Search'],
        summary: 'Cursor-paginated visible task full-text search',
        querystring: searchQuery.extend(pageQuery.shape),
        response: { 200: pageOf(searchTaskResponse), 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) =>
      taskSearchSignal.search(
        requireActor(request),
        parseSearchQuery(request.query.q),
        request.query,
      ),
  );

  app.get(
    '/search',
    {
      schema: {
        querystring: searchQuery,
        response: { 200: searchResponse, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const terms = parseSearchQuery(request.query.q);
      const [tasks, groups] = await Promise.all([
        taskSearchSignal.search(actor, terms, { limit: SEARCH_TASK_LIMIT }),
        searchByName(db, actor, terms.words),
      ]);
      return { tasks: tasks.items, ...groups };
    },
  );
};
