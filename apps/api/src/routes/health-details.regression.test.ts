// Regression: the public health check says only whether the API and its database answer. It
// names no software or version, since anyone may call it without logging in.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, type TestApp } from '../test/helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => t.close());

test('the health check answers only that the API and its database are up', async () => {
  const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });

  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ status: 'ok', db: 'ok' });
  expect(res.body).not.toMatch(/postgres/i);
});
