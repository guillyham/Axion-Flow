// Real SDK clients exercise both MCP transports against a throwaway API/database.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';
import { afterEach, beforeEach, expect, test } from 'vitest';

let t: TestApp;
let cookie: string;
let base: string;
const clients: Client[] = [];
const children: ChildProcessWithoutNullStreams[] = [];
beforeEach(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  base = await t.app.listen({ host: '127.0.0.1', port: 0 });
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  for (const child of children.splice(0)) {
    child.stdin.end();
    if (child.exitCode !== null) continue;
    const force = setTimeout(() => child.kill(), 3_000);
    try {
      await once(child, 'exit');
    } finally {
      clearTimeout(force);
    }
  }
  await t.close();
});
async function api(method: 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) {
  const response = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
  expect(response.statusCode).toBeLessThan(300);
  return response.statusCode === 204 ? null : response.json();
}
async function fixture() {
  const bot = await api('POST', '/integrations/bots', { name: 'MCP reader' });
  const board = await api('POST', '/boards', { name: 'MCP visible', memberIds: [bot.id] });
  const hidden = await api('POST', '/boards', { name: 'MCP hidden' });
  const customer = await api('POST', '/clients', { name: 'MCP client' });
  const project = await api('POST', '/projects', { name: 'MCP project', clientId: customer.id });
  const task = await api('POST', '/tasks', {
    boardId: board.id,
    title: 'Autenticação especial MCP',
    projectId: project.id,
    description: '<p>Integração de autenticação federada.</p>',
  });
  const secretTask = await api('POST', '/tasks', {
    boardId: hidden.id,
    title: 'Autenticação especial oculta',
    projectId: project.id,
    description: '<p>Não revelar este trecho.</p>',
  });
  await api('PATCH', `/tasks/${task.number}`, { title: 'Autenticação especial MCP revisada' });
  await api('POST', `/tasks/${task.number}/comments`, { body: '<p>Comentário visível</p>' });
  return { bot, board, hidden, project, task, secretTask };
}
async function connect(bot: { credentials: { appKey: string; userToken: string } }) {
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/api/v1/mcp`), {
      requestInit: {
        headers: { 'App-Key': bot.credentials.appKey, 'User-Token': bot.credentials.userToken },
      },
    }),
  );
  return client;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const response = await client.callTool({ name, arguments: args });
  const text = (response.content as { type: string; text?: string }[]).find(
    (item) => item.type === 'text',
  )?.text;
  return { response, value: response.structuredContent ?? JSON.parse(text ?? '{}') };
}

test('the seven read-only tools answer through the existing API and paginate', async () => {
  const f = await fixture();
  const client = await connect(f.bot);
  const tools = await client.listTools();
  expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
    'get_task',
    'list_boards',
    'list_people',
    'list_projects',
    'search_tasks',
    'task_comments',
    'task_history',
  ]);
  expect(tools.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
  expect((await call(client, 'get_task', { number: f.task.number })).value).toMatchObject({
    number: f.task.number,
    boardName: 'MCP visible',
    description: '<p>Integração de autenticação federada.</p>',
  });
  expect(
    (await call(client, 'task_comments', { number: f.task.number, limit: 1 })).value,
  ).toMatchObject({
    items: [expect.objectContaining({ body: '<p>Comentário visível</p>' })],
    nextCursor: null,
  });
  const history = await call(client, 'task_history', { number: f.task.number, limit: 1 });
  expect(history.value.items).toHaveLength(1);
  expect(typeof history.value.nextCursor).toBe('string');
  const next = await call(client, 'task_history', {
    number: f.task.number,
    limit: 1,
    cursor: history.value.nextCursor,
  });
  expect(next.value.items[0].id).not.toBe(history.value.items[0].id);
  expect(
    (await call(client, 'list_boards', { limit: 1 })).value.items.map(
      (row: { id: string }) => row.id,
    ),
  ).toEqual([f.board.id]);
  expect((await call(client, 'list_projects')).value.items).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: f.project.id })]),
  );
  expect(
    (await call(client, 'list_people')).value.items.some(
      (row: { id: string }) => row.id === f.bot.id,
    ),
  ).toBe(false);
  const found = await call(client, 'search_tasks', { q: 'autenticacao', limit: 1 });
  expect(found.value.items.map((row: { number: number }) => row.number)).toEqual([f.task.number]);
  expect(found.value.nextCursor).toBeNull();
});

test('hidden tasks never appear in tools, excerpts, counts or errors; input caps are enforced', async () => {
  const f = await fixture();
  const client = await connect(f.bot);
  for (const tool of ['get_task', 'task_history', 'task_comments']) {
    const result = await call(client, tool, { number: f.secretTask.number });
    expect(result.response.isError).toBe(true);
    expect(result.value).toMatchObject({ error: { status: 404, code: 'not_found' } });
    expect(JSON.stringify(result)).not.toContain('Não revelar');
  }
  const result = await client.callTool({ name: 'list_people', arguments: { limit: 101 } });
  expect(result.isError).toBe(true);
  const invalid = await client.callTool({
    name: 'get_task',
    arguments: { number: 1, path: '/integrations/bots' },
  });
  expect(invalid.isError).toBe(true);
  await api('DELETE', `/boards/${f.board.id}/members/${f.bot.id}`);
  const removed = await call(client, 'get_task', { number: f.task.number });
  expect(removed.response.isError).toBe(true);
  expect(removed.value.error.status).toBe(404);
  const search = await call(client, 'search_tasks', { q: 'autenticacao' });
  expect(search.value).toEqual({ items: [], nextCursor: null });
});

test('MCP rejects people credentials, unauthenticated requests and browser origins outside this installation', async () => {
  const f = await fixture();
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    },
  };
  expect(
    (await t.app.inject({ method: 'POST', url: '/api/v1/mcp', payload: body })).statusCode,
  ).toBe(401);
  expect(
    (await t.app.inject({ method: 'POST', url: '/api/v1/mcp', headers: { cookie }, payload: body }))
      .statusCode,
  ).toBe(404);
  const headers = {
    'app-key': f.bot.credentials.appKey,
    'user-token': f.bot.credentials.userToken,
    accept: 'application/json, text/event-stream',
  };
  expect(
    (
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/mcp',
        headers: { ...headers, origin: 'https://untrusted.invalid' },
        payload: body,
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/mcp',
        headers: { ...headers, host: 'untrusted.invalid' },
        payload: body,
      })
    ).statusCode,
  ).toBe(403);
});

test('the stdio process initializes and reads the same bot-visible task without stdout noise', async () => {
  const f = await fixture();
  const environment: Record<string, string> = {
    RR_MCP_API_URL: `${base}/api/v1`,
    RR_MCP_APP_KEY: f.bot.credentials.appKey,
    RR_MCP_USER_TOKEN: f.bot.credentials.userToken,
  };
  for (const name of ['PATH', 'SystemRoot', 'TEMP', 'TMP'])
    if (process.env[name]) environment[name] = process.env[name]!;
  const child = spawn(
    process.execPath,
    [
      '--import',
      new URL('../../../../node_modules/tsx/dist/loader.mjs', import.meta.url).href,
      fileURLToPath(new URL('../../../mcp/src/stdio.ts', import.meta.url)),
    ],
    { cwd: t.filesDir, windowsHide: true, stdio: 'pipe', env: environment },
  );
  children.push(child);
  const pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >();
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    try {
      const message = JSON.parse(line);
      const waiting = pending.get(message.id);
      if (waiting) {
        pending.delete(message.id);
        waiting.resolve(message);
      }
    } catch {
      for (const waiting of pending.values())
        waiting.reject(new Error('Non-protocol output on stdout'));
      pending.clear();
    }
  });
  child.on('error', (error) => {
    for (const waiting of pending.values()) waiting.reject(error);
    pending.clear();
  });
  let id = 0;
  const rpc = async (method: string, params?: object) => {
    id += 1;
    const requestId = id;
    const result = new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('Stdio reply timed out'));
      }, 10_000);
      pending.set(requestId, {
        resolve: (value) => {
          clearTimeout(timeout);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    return result;
  };
  expect(
    (
      await rpc('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      })
    ).result.serverInfo.name,
  ).toBe('axion-flow');
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  expect((await rpc('tools/list')).result.tools).toHaveLength(7);
  const visible = await rpc('tools/call', {
    name: 'get_task',
    arguments: { number: f.task.number },
  });
  expect(visible.result.structuredContent.number).toBe(f.task.number);
  const hidden = await rpc('tools/call', {
    name: 'get_task',
    arguments: { number: f.secretTask.number },
  });
  expect(hidden.result.isError).toBe(true);
  expect(hidden.result.structuredContent.error.status).toBe(404);
  lines.close();
});
