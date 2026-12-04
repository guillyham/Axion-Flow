// The route catalogue: every route the API registers, once. The sweep calls each row as every kind
// of caller; the coverage guard compares the rows with Fastify's route table, so a new endpoint
// fails the build until it has a row here (and the tests the row names).
import { accountRoutes, documentationRoutes } from './catalogue-account.js';
import { boardRoutes } from './catalogue-boards.js';
import { companyRoutes } from './catalogue-company.js';
import { taskRoutes } from './catalogue-tasks.js';
import type { RouteCase, UncalledRoute } from './route-case.js';

export const sweptRoutes: RouteCase[] = [
  ...accountRoutes,
  ...companyRoutes,
  ...boardRoutes,
  ...taskRoutes,
];

/** Registered routes the sweep does not call through `app.inject`, and why. */
export const uncalledRoutes: UncalledRoute[] = [
  ...documentationRoutes,
  {
    route: 'GET /api/v1/live',
    tests: ['apps/api/src/realtime/ws.test.ts'],
    reason: 'A WebSocket: app.inject cannot upgrade; ws.test.ts connects to a listening app.',
  },
];
