// The API sweep: every route of the route catalogue (test/api-sweep/catalogue.ts), black box
// through app.inject, as each kind of caller. For each route it checks
// - no login → 401, even with input that would not validate (who asks comes before what they send);
// - input that does not validate → 400;
// - the permission matrix row: admin, member, guest, follower-only person, read-only bot and the
//   admin of another company each get the status the row says;
// - another company's admin never reaches anything by id: 404, never 403 (spec §10, visibility.ts);
// - nothing answers 5xx, and a success passes the route's response schema (the serializer
//   refuses anything else with a 500) or, for files, has the declared content type.
// The routes' own test files (named in each row) cover their conflicts and business rules.
import { writeFileSync } from 'node:fs';
import { events } from '@rr/db';
import { count } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { sweptRoutes } from '../test/api-sweep/catalogue.js';
import type { RouteCase } from '../test/api-sweep/route-case.js';
import {
  buildWorld,
  CALLERS,
  type Caller,
  type Method,
  type SweepRequest,
  type World,
} from '../test/api-sweep/world.js';

/**
 * Set `API_SWEEP_RECORD` to a file path to write each route's actual statuses there instead of
 * checking them: the way to fill the outcomes of a new row, to be read and confirmed by hand.
 */
const recordTo = process.env.API_SWEEP_RECORD;
const recorded: Record<string, Record<Caller, number>> = {};

/** The holiday lookup calls public services; here they answer from synthetic data. */
async function fakeHolidayServices(input: string | URL | Request): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('servicodados.ibge.gov.br')) {
    return Response.json([{ id: 3509502, nome: 'Campinas' }]);
  }
  throw new Error(`The API sweep makes no real HTTP request (${new URL(url).host})`);
}

let w: World;

beforeAll(async () => {
  vi.stubGlobal('fetch', fakeHolidayServices);
  w = await buildWorld();
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await w?.t.close();
  if (recordTo) writeFileSync(recordTo, JSON.stringify(recorded, null, 1));
});

function split(key: RouteCase['route']): { method: Method; path: string } {
  const [method, url] = key.split(' ') as [Method, string];
  return { method, path: url.slice('/api/v1'.length) };
}

async function send(
  caller: Caller | null,
  method: Method,
  request: SweepRequest,
): Promise<{ status: number; body: any; contentType: string }> {
  const res = await w.app.inject({
    method,
    url: `/api/v1${request.url}`,
    headers: {
      ...(caller === null ? {} : w.credentials[caller]),
      ...(request.raw ? { 'content-type': request.raw.contentType } : {}),
      ...request.headers,
    },
    ...(request.raw
      ? { payload: request.raw.body }
      : request.payload === undefined
        ? {}
        : { payload: request.payload as object }),
  });
  const contentType = String(res.headers['content-type'] ?? '');
  const body = contentType.includes('json') && res.body !== '' ? res.json() : res.body;
  return { status: res.statusCode, body, contentType };
}

/** The request that should fail validation, per the row's `invalid` (see route-case.ts). */
async function invalidRequest(row: RouteCase): Promise<SweepRequest | null> {
  const { path } = split(row.route);
  const valid = await row.request(w, 'admin');
  const hasBody = valid.payload !== undefined || valid.raw !== undefined;
  const how =
    row.invalid ?? (hasBody ? 'array body' : path.includes(':number') ? 'bad number' : null);
  if (how === null) throw new Error(`${row.route}: say how its input fails (invalid)`);
  if (how === 'takes no input') return null;
  if (how === 'array body') return { url: valid.url, payload: [], headers: valid.headers };
  if (how === 'bad number') {
    return { ...valid, url: valid.url.replace(/^\/tasks\/\d+/, '/tasks/abc') };
  }
  if (how === 'no query') return { ...valid, url: valid.url.split('?')[0]! };
  return how(w);
}

describe.each(sweptRoutes.map((row) => [row.route, row] as const))('%s', (_key, row) => {
  const { method } = split(row.route);
  const hasPathIds = row.route.includes('/:');

  test.skipIf(row.isPublic === true)('asks for a login first: 401 without one', async () => {
    const valid = await row.request(w, 'admin');
    expect((await send(null, method, stripCredentials(valid))).status).toBe(401);
    const invalid = await invalidRequest(row);
    if (invalid) expect((await send(null, method, stripCredentials(invalid))).status).toBe(401);
  });

  test('refuses input that does not validate: 400', async () => {
    const invalid = await invalidRequest(row);
    if (invalid === null) return;
    const res = await send('admin', method, invalid);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.code).toBe('validation');
  });

  test('answers each kind of caller as the permission matrix says', async () => {
    const actual = {} as Record<Caller, number>;
    for (const caller of [...CALLERS].reverse()) {
      const res = await send(caller, method, await row.request(w, caller));
      actual[caller] = res.status;
      expect(res.status, `${caller}: ${JSON.stringify(res.body)}`).toBeLessThan(500);
      if (res.status < 300 && row.binary) expect(res.contentType).toContain(row.binary);
      if (res.status >= 400) expect(res.body.error?.code, `${caller}`).toBeDefined();
    }
    if (recordTo) {
      recorded[row.route] = actual;
      return;
    }
    expect(actual).toEqual(row.outcomes);
  });

  test.skipIf(!hasPathIds)("never lets another company's admin reach it by id: 404", async () => {
    const res = await send('stranger', method, await row.request(w, 'stranger'));
    expect(res.status).toBe(404);
  });
});

/** Only a person signed in through the browser may call these (`requiresBrowserSession`). */
const BROWSER_SESSION_ROUTES: readonly string[] = [
  'GET /api/v1/company/imports',
  'GET /api/v1/company/imports/runrunit',
  'POST /api/v1/company/imports/runrunit',
  'POST /api/v1/company/imports/stop',
  'POST /api/v1/integrations/bots',
  'GET /api/v1/api-tokens',
  'POST /api/v1/api-tokens',
  'DELETE /api/v1/api-tokens/:id',
  'POST /api/v1/users/:id/temporary-password',
  'DELETE /api/v1/users/:id/sessions',
  'GET /api/v1/company/backups',
  'PUT /api/v1/company/backups/settings',
  'POST /api/v1/company/backups/destinations',
  'POST /api/v1/company/backups/destinations/test',
  'PUT /api/v1/company/backups/destinations/:id',
  'DELETE /api/v1/company/backups/destinations/:id',
  'POST /api/v1/company/backups/runs',
  'GET /api/v1/company/backups/runs/:id/download',
  'DELETE /api/v1/company/backups/runs/:id',
  'POST /api/v1/company/backups/installation',
  'GET /api/v1/company/backups/restore',
  'POST /api/v1/company/backups/restore',
  'PUT /api/v1/company/backups/restore/:id/pieces',
  'POST /api/v1/company/backups/restore/:id/check',
  'POST /api/v1/company/backups/restore/:id/start',
  'DELETE /api/v1/company/backups/restore/:id',
];
const SESSION_REQUIRED = {
  code: 'session_required',
  message: 'Only a person signed in through the browser can do this',
};
const READ_ONLY = { code: 'forbidden', message: 'This identity has read-only API access' };

// Bots only read (docs/permissions.md, "Bots stay read-only"). The sweep above says it of one on
// Somente leitura; here its profile refuses nothing, so what stops it is being a bot: its error
// says so, or that the route takes a browser session, which a bot never has.
describe('a bot on Administrador', () => {
  /**
   * Every write route, and the reads for a browser session only. `/mcp` is no write: its POST
   * carries read-only questions (mcp.test.ts).
   */
  const refused = sweptRoutes.filter(
    (row) =>
      BROWSER_SESSION_ROUTES.includes(row.route) ||
      (!row.route.startsWith('GET ') && !row.route.endsWith(' /api/v1/mcp')),
  );
  const eventCount = async () => (await w.t.db.select({ count: count() }).from(events))[0]!.count;

  beforeAll(async () => {
    const { items } = await w.admin('GET', '/permission-profiles');
    const administrador = items.find(
      (profile: { builtInRole: string | null }) => profile.builtInRole === 'admin',
    );
    await w.admin('PUT', `/permission-profiles/${administrador.id}/people`, {
      userIds: [w.users.bot.id],
    });
  });

  test('the routes for a browser session only are all in the sweep', () => {
    const swept = sweptRoutes.map((row) => row.route as string);
    expect(BROWSER_SESSION_ROUTES.filter((route) => !swept.includes(route))).toEqual([]);
  });

  test.each(refused.map((row) => [row.route, row] as const))('%s', async (_key, row) => {
    const request = await row.request(w, 'bot');
    const eventsBefore = await eventCount();
    const res = await send('bot', split(row.route).method, request);
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    const error = BROWSER_SESSION_ROUTES.includes(row.route) ? SESSION_REQUIRED : READ_ONLY;
    expect(res.body.error).toMatchObject(error);
    expect(await eventCount()).toBe(eventsBefore);
  });
});

/** The request as someone with no credentials sends it. */
function stripCredentials(request: SweepRequest): SweepRequest {
  const headers = { ...request.headers };
  delete headers.cookie;
  return { ...request, headers };
}
