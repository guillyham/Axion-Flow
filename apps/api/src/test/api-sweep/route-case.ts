// One row of the route catalogue (catalogue.ts): what a route is, how to call it, which test
// files cover its behaviour in depth, and what each kind of caller gets back. The sweep
// (routes/api-sweep.test.ts) runs every row; the coverage guard (routes/route-coverage.test.ts)
// fails when a registered route has no row.
import type { Caller, Method, SweepRequest, World } from './world.js';

/** `'GET /api/v1/tasks/:number'`: the method and the path exactly as Fastify registered it. */
export type RouteKey = `${Method} /api/${string}`;

/** What each caller gets back: the row of the permission matrix for this route. */
export type Outcomes = Record<Caller, number>;

/**
 * How to make the request fail validation (400):
 * - `'array body'`: the request with a JSON array as its body (default when it has a body);
 * - `'bad number'`: the task number in the path replaced with `abc` (default for `:number`);
 * - `'no query'`: the request without its query string (required query parameters);
 * - a builder for anything else;
 * - `'takes no input'`: nothing the caller sends is validated, so there is no 400 to test.
 */
export type InvalidCase =
  | 'array body'
  | 'bad number'
  | 'no query'
  | 'takes no input'
  | ((world: World) => Promise<SweepRequest>);

export type RouteCase = {
  route: RouteKey;
  /**
   * Test files (relative to the repository) that test this route's behaviour beyond the sweep:
   * success, conflicts and refusals. Each must name the route's path; the guard checks it.
   */
  tests: string[];
  /** A fresh request for this caller: targets made now, so one caller never spoils another. */
  request(world: World, caller: Caller): Promise<SweepRequest>;
  /** The status each caller gets. */
  outcomes: Outcomes;
  invalid?: InvalidCase;
  /** Needs no login: no 401 check. */
  isPublic?: true;
  /**
   * Answers with a body that is not JSON (a file, a spreadsheet): the serializer checks no
   * schema, so the sweep checks the content type instead.
   */
  binary?: string;
};

/** Routes the sweep cannot call through `app.inject`, with where they are tested instead. */
export type UncalledRoute = { route: RouteKey; tests: string[]; reason: string };

export function route(
  key: RouteKey,
  tests: string[],
  request: RouteCase['request'],
  outcomes: Outcomes,
  extra: Omit<RouteCase, 'route' | 'tests' | 'request' | 'outcomes'> = {},
): RouteCase {
  return { route: key, tests, request, outcomes, ...extra };
}

/** `outcomes('200 200 404 404 200 404')`: admin, member, guest, follower, bot, stranger. */
export function outcomes(statuses: string): Outcomes {
  // 'RECORD': a row not yet filled; the sweep fails it unless run with API_SWEEP_RECORD.
  if (statuses === 'RECORD') statuses = '0 0 0 0 0 0';
  const [admin, member, guest, follower, bot, stranger] = statuses.split(/\s+/).map(Number);
  const all = { admin, member, guest, follower, bot, stranger };
  for (const [caller, status] of Object.entries(all)) {
    if (!Number.isInteger(status)) throw new Error(`outcomes('${statuses}'): no ${caller}`);
  }
  return all as Outcomes;
}
