// Regression: the MCP route keeps each bot's work bounded. It answers only POST (no stream is
// left open), takes one JSON-RPC message per request (no batches), a body of at most 64 KiB, and
// at most MCP_REQUESTS_PER_MINUTE requests from one bot in a minute.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';
import { MCP_BODY_BYTES_MAX, MCP_REQUESTS_PER_MINUTE } from './mcp.js';

let t: TestApp;
let botHeaders: Record<string, string>;
beforeEach(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  const cookie = await loginAs(t.app, admin);
  const bot = (
    await t.app.inject({
      method: 'POST',
      url: '/api/v1/integrations/bots',
      headers: { cookie },
      payload: { name: 'MCP reader' },
    })
  ).json();
  botHeaders = {
    'app-key': bot.credentials.appKey,
    'user-token': bot.credentials.userToken,
    accept: 'application/json, text/event-stream',
  };
});
afterEach(async () => t.close());

function toolsList(id: number) {
  return { jsonrpc: '2.0', id, method: 'tools/list' };
}

async function post(payload: unknown) {
  return t.app.inject({
    method: 'POST',
    url: '/api/v1/mcp',
    headers: { ...botHeaders, 'content-type': 'application/json' },
    payload: JSON.stringify(payload),
  });
}

test('the MCP route answers only POST: GET and DELETE are refused without opening a stream', async () => {
  for (const method of ['GET', 'DELETE'] as const) {
    const res = await t.app.inject({ method, url: '/api/v1/mcp', headers: botHeaders });

    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('POST');
  }
});

test('a batch of JSON-RPC messages is refused before any of them runs', async () => {
  const res = await post([toolsList(1), toolsList(2)]);

  expect(res.statusCode).toBe(400);
  expect(res.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } });
});

test('a request body over the limit is refused', async () => {
  const res = await post({ ...toolsList(1), params: { padding: 'x'.repeat(MCP_BODY_BYTES_MAX) } });

  expect(res.statusCode).toBe(413);
});

test('one bot gets a limited number of MCP requests a minute, then 429 until the next minute', async () => {
  for (let count = 0; count < MCP_REQUESTS_PER_MINUTE; count++) {
    expect((await post(toolsList(count))).statusCode).not.toBe(429);
  }

  const refused = await post(toolsList(0));
  t.clock.advance(60_000);
  const later = await post(toolsList(0));

  expect(refused.statusCode).toBe(429);
  expect(refused.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 } });
  expect(later.statusCode).not.toBe(429);
});
