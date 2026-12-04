// Regression (owner report, 2026-12-03, team trial through the fwt tunnel): Play did nothing.
// The web app sends Play, Pause and other bodyless POSTs with no body and no content type; the
// tunnel forwards them as `transfer-encoding: chunked` with an empty body, and Fastify refused
// every one with 415 before the route ran. An empty body without a content type is no body,
// however it travels; a real body still needs a content type the API reads.
import type { FastifyInstance } from 'fastify';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let cookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(app, admin);
});

afterAll(async () => {
  await t.close();
});

test('a bodyless POST sent chunked, as a tunnel forwards it, reaches its route', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: { cookie, 'transfer-encoding': 'chunked' },
    payload: '',
  });

  expect(res.statusCode, res.body).toBe(204);
});

test('a body without a content type is still refused', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: { cookie, 'transfer-encoding': 'chunked' },
    payload: 'something',
  });

  expect(res.statusCode).toBe(415);
  expect(res.json()).toEqual({
    error: { code: 'validation', message: 'Unsupported Media Type' },
  });
});
