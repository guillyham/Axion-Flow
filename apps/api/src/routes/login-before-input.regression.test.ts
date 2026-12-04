// Regression (API sweep, 2026-12-03): who asks comes before what they send. Six routes checked
// their input before the login, so a caller with no session and a bad path or body got 400
// (and learned which input the route expects) instead of 401. Every other route plugin asks
// for the login in a `preValidation` hook; these three plugins did not.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, type TestApp } from '../test/helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => t.close());

const requests = [
  { method: 'POST', url: '/api/v1/stages/01ANYSTAGE/organize', payload: { order: 'all' } },
  { method: 'GET', url: '/api/v1/tasks/abc/reopen-options' },
  { method: 'GET', url: '/api/v1/tasks/abc/description-edit' },
  { method: 'POST', url: '/api/v1/tasks/1/description-edit', payload: { leaseId: 'no' } },
  { method: 'POST', url: '/api/v1/tasks/1/description-edit/heartbeat', payload: {} },
  { method: 'POST', url: '/api/v1/tasks/1/description-edit/release', payload: [] },
] as const;

describe('without a login, bad input still gets 401, not 400', () => {
  test.each(requests)('$method $url', async (request) => {
    const res = await t.app.inject({
      ...request,
      payload: 'payload' in request ? request.payload : undefined,
    } as never);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthenticated');
  });
});
