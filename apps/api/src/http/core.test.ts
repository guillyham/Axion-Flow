import { UnsupportedServerError, type Db } from '@rr/db';
import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX, pageOf, pageQuery } from '@rr/shared';
import { Validator } from '@seriousme/openapi-schema-validator';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { buildApp } from '../app.js';
import { buildTestApp, testConfig, type TestApp } from '../test/helpers.js';
import { errorResponse } from './errors.js';
import { encodeCursor, pageResponse, parsePage } from './pagination.js';

type Item = { id: string; name: string };

// 53 items in 9 names, so many items share a sort key and the id has to break the tie.
const NAMES = ['Ação 🚀', 'Revisão', 'Ágil', 'beta', 'Beta', 'alfa', 'Zeta', 'ômega', 'Design'];
const ITEMS: Item[] = Array.from({ length: 53 }, (_, i) => ({
  id: `ID${String((i * 37) % 53).padStart(3, '0')}`,
  name: NAMES[i % NAMES.length]!,
}));
const byNameThenId = (a: Item, b: Item) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const SORTED = [...ITEMS].sort(byNameThenId);

/** What a real list route does with SQL: sort, start after the cursor, read one row too many. */
function listItems(source: Item[], query: unknown) {
  const { limit, cursor } = parsePage(query);
  const rows = [...source]
    .sort(byNameThenId)
    .filter(
      (item) =>
        cursor === null ||
        item.name > (cursor.key as string) ||
        (item.name === cursor.key && item.id > cursor.id),
    )
    .slice(0, limit + 1);
  return pageResponse(rows, limit, (item) => item.name);
}

let t: TestApp;
let source: Item[] = ITEMS;

beforeAll(async () => {
  t = await buildTestApp();
  // A list route like the ones later tasks add, over a fixed list instead of a table.
  t.app.withTypeProvider<ZodTypeProvider>().get(
    '/api/v1/test-items',
    {
      schema: {
        querystring: pageQuery,
        response: {
          200: pageOf(z.object({ id: z.string(), name: z.string() })),
          400: errorResponse,
        },
      },
    },
    async (request) => listItems(source, request.query),
  );
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  source = ITEMS;
});

async function getPage(query: string) {
  const res = await t.app.inject({ method: 'GET', url: `/api/v1/test-items${query}` });
  return { status: res.statusCode, body: res.json() };
}

async function walk(limit: number): Promise<{ items: Item[]; pages: number }> {
  const items: Item[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const query: string = `?limit=${limit}` + (cursor ? `&cursor=${cursor}` : '');
    const { status, body } = await getPage(query);
    expect(status).toBe(200);
    expect(body.items.length).toBeLessThanOrEqual(limit);
    items.push(...body.items);
    cursor = body.nextCursor;
    pages++;
    expect(pages).toBeLessThan(100);
  } while (cursor !== null);
  return { items, pages };
}

describe('OpenAPI', () => {
  it('serves a valid OpenAPI 3.1 document that lists the routes', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const doc = res.json();

    expect(doc.openapi).toMatch(/^3\.1\.\d+$/);
    const validator = new Validator();
    const result = await validator.validate(doc);
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    // Regression (owner report, 2026-12-03): the API docs still said "Project RR API"; people see
    // the product's name, Axion Flow (RR stays the internal code name).
    expect(doc.info.title).toBe('Axion Flow API');
    expect(validator.version).toBe('3.1');

    expect(doc.paths['/api/v1/auth/login'].post).toBeDefined();
    expect(doc.paths['/api/v1/health'].get).toBeDefined();
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/auth/logout',
        '/api/v1/auth/me',
        '/api/v1/api-tokens',
        '/api/v1/api-tokens/{id}',
      ]),
    );
  });

  it('describes bodies, parameters and responses from the Zod schemas', async () => {
    const doc = (await t.app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();

    const login = doc.paths['/api/v1/auth/login'].post;
    const body = login.requestBody.content['application/json'].schema;
    expect(Object.keys(body.properties).sort()).toEqual(['password', 'username']);
    expect(Object.keys(login.responses).sort()).toEqual(['204', '400', '401', '429']);
    // A 204 has no body.
    expect(login.responses['204'].content).toBeUndefined();

    const list = doc.paths['/api/v1/test-items'].get;
    const limit = list.parameters.find((p: { name: string }) => p.name === 'limit');
    expect(limit).toMatchObject({ in: 'query', required: false });
    expect(limit.schema).toMatchObject({ minimum: 1, maximum: 100, default: 50 });
    expect(list.parameters.find((p: { name: string }) => p.name === 'cursor')).toMatchObject({
      in: 'query',
      required: false,
    });
    const page = list.responses['200'].content['application/json'].schema;
    expect(page.required.sort()).toEqual(['items', 'nextCursor']);
    expect(page.properties.items.type).toBe('array');
  });

  it('leaves the documentation routes themselves out of the document', async () => {
    const doc = (await t.app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    const paths = Object.keys(doc.paths);
    expect(paths).not.toContain('/api/v1/openapi.json');
    expect(paths.filter((path) => path.startsWith('/api/docs'))).toEqual([]);
  });

  it('serves the documentation UI at /api/docs without a login', async () => {
    let res = await t.app.inject({ method: 'GET', url: '/api/docs' });
    if (res.statusCode >= 300 && res.statusCode < 400) {
      res = await t.app.inject({ method: 'GET', url: String(res.headers.location) });
    }
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.body).toContain('swagger');
  });
});

describe('health', () => {
  it('answers ok with the PostgreSQL version (17 or newer), without credentials', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({ status: 'ok', db: 'ok', postgresVersion: expect.any(String) });
    const major = Number(/^PostgreSQL (\d+)\./.exec(body.postgresVersion)?.[1]);
    expect(major).toBeGreaterThanOrEqual(17);
  });

  it('answers 503 when the database cannot be reached', async () => {
    let down = false;
    const flaky = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === 'execute' && down) return () => Promise.reject(new Error('connect refused'));
        return Reflect.get(target, prop, receiver);
      },
    });
    const app = await buildApp({ db: flaky, config: testConfig });
    try {
      down = true;
      const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ status: 'error', db: 'error', postgresVersion: null });
    } finally {
      await app.close();
    }
  });
});

describe('startup', () => {
  it('refuses to build the app on an unsupported PostgreSQL major', async () => {
    const old = { execute: async () => ({ rows: [{ version: '160012' }] }) } as unknown as Db;
    await expect(buildApp({ db: old, config: testConfig })).rejects.toThrow(UnsupportedServerError);
    await expect(buildApp({ db: old, config: testConfig })).rejects.toThrow(
      'PostgreSQL 17 or newer required, found 160012',
    );
  });
});

describe('pagination', () => {
  it.each(['0', '101', '-1', '1.5', 'abc', ''])('refuses ?limit=%s with 400', async (limit) => {
    const { status, body } = await getPage(`?limit=${limit}`);
    expect(status).toBe(400);
    expect(body.error.code).toBe('validation');
    expect(body.error.details.issues[0].path).toBe('limit');
  });

  it('accepts the limits 1 and 100', async () => {
    expect((await getPage('?limit=1')).body.items).toHaveLength(1);
    const { status, body } = await getPage(`?limit=${PAGE_LIMIT_MAX}`);
    expect(status).toBe(200);
    expect(body.items).toHaveLength(ITEMS.length);
    expect(body.nextCursor).toBeNull();
  });

  it('returns 50 items when no limit is given', async () => {
    expect(PAGE_LIMIT_DEFAULT).toBe(50);
    const { status, body } = await getPage('');
    expect(status).toBe(200);
    expect(body.items).toEqual(SORTED.slice(0, 50));
    expect(body.nextCursor).toEqual(expect.any(String));
  });

  it.each([1, 7, 10, 52, 53, 54])(
    'returns every item exactly once, in order, across pages of %i',
    async (limit) => {
      const { items, pages } = await walk(limit);
      expect(items).toEqual(SORTED);
      expect(pages).toBe(Math.ceil(SORTED.length / limit));
    },
  );

  it('ends with nextCursor null and no empty page when the last page is full', async () => {
    source = ITEMS.slice(0, 20);
    const first = await getPage('?limit=10');
    expect(first.body.items).toHaveLength(10);
    const second = await getPage(`?limit=10&cursor=${first.body.nextCursor}`);
    expect(second.body.items).toHaveLength(10);
    expect(second.body.nextCursor).toBeNull();
  });

  it('returns an empty page for an empty list', async () => {
    source = [];
    expect((await getPage('')).body).toEqual({ items: [], nextCursor: null });
  });

  it('continues from the cursor when rows were added or removed between pages', async () => {
    source = SORTED.slice(0, 20);
    const first = await getPage('?limit=10');
    // The first item goes away and a new one sorts before everything already read.
    source = [{ id: 'NEW', name: '' }, ...SORTED.slice(1, 20)];
    const second = await getPage(`?limit=10&cursor=${first.body.nextCursor}`);
    expect(second.body.items).toEqual(SORTED.slice(10, 20));
  });

  it.each(['not-a-cursor', '####', 'e30', 'WzFd', 'W251bGwsMV0'])(
    'refuses the cursor %s with 400',
    async (cursor) => {
      const { status, body } = await getPage(`?cursor=${encodeURIComponent(cursor)}`);
      expect(status).toBe(400);
      expect(body.error.code).toBe('validation');
      expect(body.error.details.issues[0].path).toBe('cursor');
    },
  );

  it('refuses a cursor longer than 1024 characters', async () => {
    const { status, body } = await getPage(`?cursor=${'A'.repeat(1025)}`);
    expect(status).toBe(400);
    expect(body.error.code).toBe('validation');
  });

  it('encodes the sort key and the id as base64url', () => {
    for (const key of ['Revisão – ação 🚀', '', 0, -12.5, 1764201600000, null]) {
      const cursor = encodeCursor({ key, id: '01KB3Q6V0000000000000000ZZ' });
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(parsePage({ cursor })).toEqual({
        limit: 50,
        cursor: { key, id: '01KB3Q6V0000000000000000ZZ' },
      });
    }
  });

  it('parsePage gives the default limit and no cursor for an empty query', () => {
    expect(parsePage({})).toEqual({ limit: 50, cursor: null });
    expect(parsePage({ limit: '20' })).toEqual({ limit: 20, cursor: null });
    expect(parsePage({ limit: 20, other: 'ignored' })).toEqual({ limit: 20, cursor: null });
    expect(() => parsePage({ limit: '0' })).toThrow('Invalid input');
  });

  it('pageResponse sorts by id alone when no sort key is given', () => {
    const rows = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
    const page = pageResponse(rows, 2);
    expect(page.items).toEqual([{ id: 'A' }, { id: 'B' }]);
    expect(parsePage({ cursor: page.nextCursor }).cursor).toEqual({ key: null, id: 'B' });
    expect(pageResponse(rows, 3)).toEqual({ items: rows, nextCursor: null });
  });
});

describe('reserved prefix', () => {
  it('registers no route under /api/v1.0', () => {
    const urls = t.app.routeTable.map((route) => route.url);
    expect(urls).toContain('/api/v1/auth/login');
    expect(urls).toContain('/api/v1/health');
    expect(urls).toContain('/api/v1/test-items');
    expect(urls.filter((url) => url.toLowerCase().startsWith('/api/v1.0'))).toEqual([]);
  });

  it('answers 404 for anything under /api/v1.0', async () => {
    for (const url of ['/api/v1.0', '/api/v1.0/', '/api/v1.0/health', '/api/v1.0/tasks']) {
      const res = await t.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
  });
});
