// The coverage guard: a registered route with no test fails the build. Fastify's route table is
// compared with the route catalogue (test/api-sweep/catalogue.ts), which the API sweep calls
// row by row; each row names the test files that cover the route in depth, and those files must
// exist and name the route. The OpenAPI document the app serves must list every route too, with
// its success response and, unless public, its 401.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sweptRoutes, uncalledRoutes } from '../test/api-sweep/catalogue.js';
import { buildTestApp, type TestApp } from '../test/helpers.js';

const REPOSITORY = resolve(import.meta.dirname, '../../../..');

/**
 * Routes the OpenAPI document leaves out on purpose (`schema: { hide: true }`): the document
 * itself, the MCP transport (JSON-RPC, described by MCP's own schema) and the live WebSocket.
 */
const UNDOCUMENTED = new Set([
  'GET /api/v1/openapi.json',
  'POST /api/v1/mcp',
  'GET /api/v1/mcp',
  'DELETE /api/v1/mcp',
  'GET /api/v1/live',
]);

let t: TestApp;
let registered: string[];
let document: {
  paths: Record<
    string,
    Record<string, { responses: Record<string, unknown>; security?: unknown[] }>
  >;
};

beforeAll(async () => {
  t = await buildTestApp();
  registered = t.app.routeTable
    .filter((route) => route.method !== 'HEAD')
    .map((route) => `${route.method} ${route.url}`);
  document = (await t.app.inject({ url: '/api/v1/openapi.json' })).json();
});
afterAll(async () => t.close());

const catalogued = [...sweptRoutes, ...uncalledRoutes];

/** `/api/v1/tasks/:number` → `/api/v1/tasks/{number}`, as the document writes paths. */
const documentPath = (url: string) => url.replace(/:([A-Za-z]+)/g, '{$1}');

/**
 * Whether a test file names the route's path. Tests write paths with their own values
 * (`/tasks/${number}/comments`) and often without the `/api/v1` prefix, or only the part after
 * the last parameter (`'/description-edit'`) when a helper adds the rest.
 */
function mentionsPath(source: string, url: string): boolean {
  const path = url.replace(/^\/api\/v1/, '');
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = escaped.replace(/:[A-Za-z]+/g, '(\\$\\{[^}]+\\}|[A-Za-z0-9-]+)');
  if (new RegExp(`${pattern}(['"\`?/]|$)`, 'm').test(source)) return true;
  const tail = path.slice(path.lastIndexOf(':')).replace(/^:[A-Za-z]+/, '');
  return path.includes(':') && tail.length > 1 && source.includes(tail);
}

describe('the route catalogue', () => {
  test('has exactly one row for every route the app registers', () => {
    const keys = catalogued.map((row) => row.route);
    expect(keys.length, 'a route has two rows').toBe(new Set(keys).size);
    const missing = registered.filter((route) => !keys.includes(route as never));
    const stale = keys.filter((key) => !registered.includes(key));
    expect(missing, 'routes with no row in test/api-sweep/catalogue*.ts').toEqual([]);
    expect(stale, 'rows for routes the app no longer registers').toEqual([]);
  });

  test('names, for every route, test files that exist and call it', () => {
    const problems: string[] = [];
    for (const row of catalogued) {
      const url = row.route.slice(row.route.indexOf(' ') + 1);
      if (row.tests.length === 0) problems.push(`${row.route}: no test file named`);
      for (const file of row.tests) {
        const path = join(REPOSITORY, file);
        if (!existsSync(path)) {
          problems.push(`${row.route}: ${file} does not exist`);
          continue;
        }
        const isDocumentation = url.startsWith('/api/docs') || url.endsWith('openapi.json');
        if (!isDocumentation && !mentionsPath(readFileSync(path, 'utf8'), url)) {
          problems.push(`${row.route}: ${file} never names ${url}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  test('registers nothing under /api/v1.0, which is reserved for the Runrun.it layer', () => {
    expect(registered.filter((route) => route.includes(' /api/v1.0'))).toEqual([]);
  });
});

describe('the OpenAPI document', () => {
  const operations = () =>
    Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => ({
        key: `${method.toUpperCase()} ${path}`,
        operation,
      })),
    );

  test('lists every /api/v1 route but the few it hides on purpose, and nothing else', () => {
    const native = registered.filter((route) => route.includes(' /api/v1/'));
    const expected = native
      .filter((route) => !UNDOCUMENTED.has(route))
      .map((route) => documentPath(route))
      .sort();
    expect(
      operations()
        .map(({ key }) => key)
        .sort(),
    ).toEqual(expected);
  });

  test('gives every route a success response, and a 401 unless it needs no login', () => {
    const problems: string[] = [];
    const publicRoutes = new Set(
      sweptRoutes.filter((row) => row.isPublic).map((row) => documentPath(row.route)),
    );
    for (const { key, operation } of operations()) {
      const codes = Object.keys(operation.responses);
      if (!codes.some((code) => code.startsWith('2'))) problems.push(`${key}: no 2xx response`);
      if (!publicRoutes.has(key) && !codes.includes('401')) problems.push(`${key}: no 401`);
    }
    expect(problems).toEqual([]);
  });
});
