// `pnpm smoke`: the whole system end to end, as separate processes, on this machine only.
//
// Starts a throwaway PostgreSQL (embedded-postgres), migrates it, starts the API (apps/api
// src/server.ts) and the worker on free ports, then over HTTP: health is ok; an admin is seeded
// with `seed:admin --password-stdin`; log in; create a board, a stage and a task titled
// `Revisão – ação 🚀`; fetch it back and compare; open the live WebSocket, move the task and wait
// for `task.moved`; wait for the worker to mark that event dispatched.
//
// Exits non-zero on any failure, and always stops what it started. Never connects to any PostgreSQL
// server other than the one it starts.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createDb, events, runMigrations } from '@rr/db';
import { startLocalPostgres } from '@rr/db/testing';
import { and, eq, isNotNull } from 'drizzle-orm';

const root = fileURLToPath(new URL('..', import.meta.url));
const TITLE = 'Revisão – ação 🚀';
const ADMIN = { username: 'smoke', password: 'senha do smoke 123', name: 'Smoke' };

const cleanups: Array<() => Promise<unknown>> = [];
const step = (message: string) => console.log(`smoke: ${message}`);

/** Thrown inside a `waitFor` probe, stops the wait at once instead of retrying. */
class Fatal extends Error {}

function fail(message: string): never {
  throw new Fatal(message);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no port')),
      );
    });
  });
}

/** A TypeScript entry point of a workspace app, run with tsx in its own folder. */
function startProcess(name: string, app: string, script: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, ['--import', 'tsx', script], {
    cwd: `${root}/apps/${app}`,
    windowsHide: true,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const keep = (chunk: Buffer) => {
    output += chunk.toString();
    if (output.length > 20_000) output = output.slice(-20_000);
  };
  child.stdout!.on('data', keep);
  child.stderr!.on('data', keep);
  cleanups.push(() => stopProcess(child));
  return { child, output: () => output, name };
}

function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 10_000).unref();
  });
}

async function waitFor<T>(
  what: string,
  ms: number,
  probe: () => Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + ms;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== undefined) return value;
    } catch (error) {
      if (error instanceof Fatal) throw error;
      last = error;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  fail(`${what} did not happen in ${ms / 1000} s${last ? ` (last error: ${String(last)})` : ''}`);
}

function runSeedAdmin(env: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/seed-admin.ts',
        '--company',
        'Empresa Smoke',
        '--username',
        ADMIN.username,
        '--name',
        ADMIN.name,
        '--password-stdin',
      ],
      { windowsHide: true, cwd: `${root}/apps/api`, env: { ...process.env, ...env } },
    );
    let output = '';
    child.stdout.on('data', (c) => (output += String(c)));
    child.stderr.on('data', (c) => (output += String(c)));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
    child.stdin.end(`${ADMIN.password}\n`);
  });
}

async function main(): Promise<void> {
  step('starting a throwaway PostgreSQL');
  const postgres = await startLocalPostgres();
  cleanups.push(() => postgres.stop());

  step('running migrations');
  const db = createDb(postgres.url);
  cleanups.push(() => db.$client.end());
  await runMigrations(db);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = {
    DATABASE_URL: postgres.url,
    SESSION_SECRET: randomBytes(32).toString('hex'),
    PUBLIC_URL: base,
    PORT: String(port),
    HOST: '127.0.0.1',
    NODE_ENV: 'development',
  };

  step('starting the API and the worker');
  const api = startProcess('api', 'api', 'src/server.ts', env);
  const worker = startProcess('worker', 'worker', 'src/main.ts', env);
  for (const p of [api, worker]) {
    p.child.once('exit', (code) => {
      if (!stopping) console.error(`smoke: ${p.name} exited early (${code})\n${p.output()}`);
    });
  }

  const health = await waitFor('API health', 120_000, async () => {
    if (api.child.exitCode !== null)
      fail(`the API exited (${api.child.exitCode}):\n${api.output()}`);
    const res = await fetch(`${base}/api/v1/health`);
    return res.ok ? ((await res.json()) as { status: string }) : undefined;
  });
  if (health.status !== 'ok') fail(`health: ${JSON.stringify(health)}`);
  step(`health ok (${JSON.stringify(health)})`);

  const seeded = await runSeedAdmin(env);
  if (seeded.code !== 0) fail(`seed:admin failed (${seeded.code}): ${seeded.output}`);
  if (seeded.output.includes(ADMIN.password)) fail('seed:admin printed the password');
  step('admin seeded');

  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: ADMIN.username, password: ADMIN.password }),
  });
  const session = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .find((c) => c.startsWith('rr_session='));
  if (login.status !== 204 || !session) fail(`login: ${login.status} ${await login.text()}`);
  step('logged in');

  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { cookie: session, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) fail(`${method} ${path} → ${res.status} ${text}`);
    return JSON.parse(text) as T;
  };

  const board = await call<{ id: string }>('POST', '/boards', { name: 'Quadro do smoke' });
  const stage = await call<{ id: string }>('POST', `/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const created = await call<{ number: number; title: string }>('POST', '/tasks', {
    boardId: board.id,
    title: TITLE,
  });
  const fetched = await call<{ number: number; title: string; stageId: string }>(
    'GET',
    `/tasks/${created.number}`,
  );
  if (fetched.title !== TITLE) {
    fail(`task title came back as ${JSON.stringify(fetched.title)}, sent ${JSON.stringify(TITLE)}`);
  }
  step(`board, stage and task #${created.number} created; title round-trips`);

  // Browsers cannot set headers on a WebSocket, and neither can Node's: use an API token.
  const { token } = await call<{ token: string }>('POST', '/api-tokens', {
    kind: 'personal',
    name: 'smoke',
  });
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/live?token=${token}`);
  cleanups.push(async () => socket.close());
  const messages: Array<{
    op: string;
    topic?: string;
    event?: { type: string; entityId: string };
  }> = [];
  socket.addEventListener('message', (m) => messages.push(JSON.parse(String(m.data))));
  socket.addEventListener('close', (e) => {
    if (!stopping) console.error(`smoke: live socket closed (${e.code} ${e.reason})`);
  });
  await waitFor('live socket open', 10_000, async () =>
    socket.readyState === 1 ? true : undefined,
  );
  const topic = `board:${board.id}`;
  socket.send(JSON.stringify({ op: 'subscribe', topic }));
  await waitFor('subscribe', 10_000, async () =>
    messages.find((m) => m.op === 'subscribed' && m.topic === topic),
  );

  await call('POST', `/tasks/${created.number}/move`, { stageId: stage.id });
  const moved = await waitFor('task.moved on the live socket', 15_000, async () =>
    messages.find((m) => m.op === 'event' && m.event?.type === 'task.moved'),
  );
  step(`live event ${moved.event!.type} arrived`);

  await waitFor('the worker dispatching task.moved', 30_000, async () => {
    const rows = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.type, 'task.moved'), isNotNull(events.dispatchedAt)));
    return rows.length > 0 ? true : undefined;
  });
  step('the worker dispatched it');
  if (worker.child.exitCode !== null) fail(`the worker exited:\n${worker.output()}`);
}

let stopping = false;
async function stopAll(): Promise<void> {
  stopping = true;
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch (error) {
      console.error('smoke: cleanup failed:', error);
    }
  }
}

process.on('SIGINT', () => void stopAll().then(() => process.exit(130)));

main()
  .then(async () => {
    await stopAll();
    console.log('smoke: PASS');
  })
  .catch(async (error: unknown) => {
    console.error(`smoke: FAIL: ${error instanceof Error ? error.message : String(error)}`);
    await stopAll();
    process.exitCode = 1;
  });
