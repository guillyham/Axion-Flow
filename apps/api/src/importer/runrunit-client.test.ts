import {
  createRunrunitClient,
  RunrunitError,
  RunrunitRateLimitError,
  type RunrunitClientOptions,
} from './runrunit-client.js';

const credentials = { appKey: 'test-app-key-123', userToken: 'test-user-token-456' };

type Call = { url: string; init: RequestInit };

/** A fetch that answers each call with the next response and records what was asked. */
function fakeFetch(responses: (() => Response)[]) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('No more fake responses');
    return next();
  };
  return { fetch, calls };
}

const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function clientWith(fetch: typeof globalThis.fetch, extra: Partial<RunrunitClientOptions> = {}) {
  const pauses: number[] = [];
  const client = createRunrunitClient({
    ...credentials,
    fetch,
    pauseMs: 1500,
    sleep: async (ms) => {
      pauses.push(ms);
    },
    ...extra,
  });
  return { client, pauses };
}

test('get sends a GET to the API with the App-Key and User-Token headers and returns the JSON', async () => {
  const { fetch, calls } = fakeFetch([json([{ id: 1 }])]);
  const { client } = clientWith(fetch);

  const body = await client.get('/task_types');

  expect(body).toEqual([{ id: 1 }]);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe('https://runrun.it/api/v1.0/task_types');
  expect(calls[0]!.init.method).toBe('GET');
  const headers = new Headers(calls[0]!.init.headers);
  expect(headers.get('App-Key')).toBe(credentials.appKey);
  expect(headers.get('User-Token')).toBe(credentials.userToken);
  expect(client.requestCount).toBe(1);
});

test('requests run one at a time, with a pause before every request but the first', async () => {
  const order: string[] = [];
  let releaseFirst!: () => void;
  const firstAnswered = new Promise<void>((resolve) => (releaseFirst = resolve));
  const fetch: typeof globalThis.fetch = async (url) => {
    const path = new URL(String(url)).pathname;
    order.push(`start ${path}`);
    if (path.endsWith('/first')) await firstAnswered;
    order.push(`end ${path}`);
    return json([])();
  };
  const { client, pauses } = clientWith(fetch, {
    sleep: async (ms) => {
      pauses.push(ms);
      order.push(`pause ${ms}`);
    },
  });

  const first = client.get('/first');
  const second = client.get('/second');
  await new Promise((resolve) => setTimeout(resolve, 10));
  releaseFirst();
  await Promise.all([first, second]);

  expect(order).toEqual([
    'start /api/v1.0/first',
    'end /api/v1.0/first',
    'pause 1500',
    'start /api/v1.0/second',
    'end /api/v1.0/second',
  ]);
  expect(client.requestCount).toBe(2);
});

// Half a second (2026-12-04) went over Runrun.it's limit of 100 a minute on the owner's server
// import (2026-12-08): fast answers left only the pause between requests. 0.8 s keeps a run at 75
// a minute or fewer, whatever each request takes.
test('without a pause given, the client waits 0.8 seconds between requests', async () => {
  const { fetch } = fakeFetch([json([]), json([])]);
  const { client, pauses } = clientWith(fetch, { pauseMs: undefined });

  await client.get('/first');
  await client.get('/second');

  expect(pauses).toEqual([800]);
});

test('a 429 stops the client: that request and every later one fail without another request', async () => {
  const { fetch, calls } = fakeFetch([json({ error: 'slow down' }, 429), json([])]);
  const { client } = clientWith(fetch);

  await expect(client.get('/task_types')).rejects.toBeInstanceOf(RunrunitRateLimitError);
  await expect(client.get('/boards')).rejects.toBeInstanceOf(RunrunitRateLimitError);
  expect(calls).toHaveLength(1);
});

test('an error answer names the path and the status, never the credentials', async () => {
  const { fetch } = fakeFetch([json({ error: 'unauthorized' }, 401)]);
  const { client } = clientWith(fetch);

  const error: unknown = await client.get('/task_types').catch((e: unknown) => e);

  expect(error).toBeInstanceOf(RunrunitError);
  expect((error as RunrunitError).status).toBe(401);
  const text = `${(error as Error).message} ${JSON.stringify(error)}`;
  expect(text).toContain('/task_types');
  expect(text).toContain('401');
  expect(text).not.toContain(credentials.appKey);
  expect(text).not.toContain(credentials.userToken);
});

test('the client refuses to start without both credentials', () => {
  expect(() => createRunrunitClient({ appKey: '', userToken: 'x' })).toThrow(/RUNRUNIT_APP_KEY/);
  expect(() => createRunrunitClient({ appKey: 'x', userToken: '' })).toThrow(/RUNRUNIT_USER_TOKEN/);
});
