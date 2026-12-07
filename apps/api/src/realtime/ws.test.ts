import { boardMembers, events, type Db } from '@rr/db';
import { newId, type StoredEvent } from '@rr/shared';
import { and, count, eq, isNotNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { createPollingEventFeed, type EventFeed } from './feed.js';
import {
  connect as openClient,
  listen as listenOn,
  within,
  type Client,
  type ConnectOptions,
} from './live-test-client.js';

/** Short, so no test waits for real seconds. */
const POLL_MS = 10;
/** The plan's limit for a revoked credential to lose its socket. */
const REVOKE_WITHIN_MS = 2000;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
/** Every task belongs to a project: one per company. */
let projectId: string;
let otherProjectId: string;
/** `ws://127.0.0.1:<port>` of the main app. */
let base: string;

let admin: TestUser;
let manager: TestUser;
let member: TestUser;
/** A member of the company who is on no board. */
let outsider: TestUser;
let otherAdmin: TestUser;
const cookies = {} as Record<'admin' | 'manager' | 'member' | 'outsider' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

/** Created by the manager, with the member on it. */
let board: any;
let backlog: any;
let doing: any;
let task: any;
/** A board only the admin watches; `flush` writes to it. */
let markerTask: any;
let watcher: Client;

const extraApps: TestApp[] = [];
const feeds: EventFeed[] = [];
const clients: Client[] = [];

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

/** Opens a socket (live-test-client.ts) that `afterAll` terminates. */
async function connect(to: string, opts: ConnectOptions = {}): Promise<Client> {
  const client = await openClient(to, opts);
  clients.push(client);
  return client;
}

async function listen(testApp: TestApp): Promise<string> {
  return listenOn(testApp.app);
}

type Reply = { status: number; body: any };

async function call(
  who: Who | { bearer: string },
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
  on: FastifyInstance = app,
): Promise<Reply> {
  const headers: Record<string, string> =
    typeof who === 'string' ? { cookie: cookies[who] } : { authorization: `Bearer ${who.bearer}` };
  const res = await on.inject({
    method,
    url: `/api/v1${path}`,
    headers,
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function created(who: Who, path: string, payload: unknown): Promise<any> {
  const res = await call(who, 'POST', path, payload);
  expect(res.status).toBe(201);
  return res.body;
}

async function move(number: number, stageId: string, who: Who = 'manager'): Promise<void> {
  const res = await call(who, 'POST', `/tasks/${number}/move`, { stageId });
  expect(res.status).toBe(200);
}

async function logout(cookie: string, on: FastifyInstance = app): Promise<void> {
  const res = await on.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie } });
  expect(res.statusCode).toBe(204);
}

async function lastEvent(entityId: string): Promise<StoredEvent> {
  const rows = await db.select().from(events).where(eq(events.entityId, entityId));
  return (rows as StoredEvent[]).sort((a, b) => a.seq - b.seq).at(-1)!;
}

/**
 * Resolves once nothing written before the call can still reach `subjects`: the relay handles
 * events one after the other, so when the watcher has a marker event written now, every earlier
 * event was already sent to whoever gets it; a round trip on each subject's own socket then
 * proves those sends have arrived.
 */
async function flush(...subjects: Client[]): Promise<void> {
  const title = `Marcador ${newId()}`;
  const res = await call('admin', 'PATCH', `/tasks/${markerTask.number}`, { title });
  expect(res.status).toBe(200);
  await watcher.waitFor(
    (m) => m.op === 'event' && m.event.payload?.after?.title === title,
    'the marker event',
  );
  for (const subject of subjects) await subject.roundTrip();
}

beforeAll(async () => {
  t = await buildTestApp({ live: { pollMs: POLL_MS } });
  ({ app, db } = t);
  base = await listen(t);

  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  ({ admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const [who, user] of Object.entries({ admin, manager, member, outsider, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  projectId = await createTestProject(db, admin);
  otherProjectId = await createTestProject(db, otherAdmin);

  board = await created('manager', '/boards', { name: 'Produção' });
  backlog = board.stages[0];
  doing = await created('manager', `/boards/${board.id}/stages`, { name: 'Fazendo' });
  await created('manager', `/boards/${board.id}/members`, { userId: member.id });
  task = await created('manager', '/tasks', {
    boardId: board.id,
    projectId,
    title: 'Revisão – ação 🚀',
  });

  const markerBoard = await created('admin', '/boards', { name: 'Marcador' });
  markerTask = await created('admin', '/tasks', {
    boardId: markerBoard.id,
    projectId,
    title: 'Marcador',
  });
  watcher = await connect(base, { cookie: cookies.admin });
  expect((await watcher.subscribe(`board:${markerBoard.id}`)).op).toBe('subscribed');
});

afterAll(async () => {
  for (const client of clients) client.ws.terminate();
  for (const feed of feeds) await feed.close();
  for (const extra of extraApps) await extra.close();
  await t?.close();
});

// ---------------------------------------------------------------------------------------------
// the feed
// ---------------------------------------------------------------------------------------------

describe('createPollingEventFeed', () => {
  function row(companyId: string) {
    return {
      id: newId(),
      companyId,
      type: 'task.updated',
      entityType: 'task',
      entityId: newId(),
      actorType: 'system',
      actorId: 'system',
      payload: { before: { title: 'a' }, after: { title: 'b' } },
      occurredAt: new Date(),
    };
  }

  /** A started feed that records the ids it delivers. */
  async function startFeed() {
    const feed = createPollingEventFeed(db, { pollMs: POLL_MS });
    feeds.push(feed);
    await feed.started;
    const delivered: string[] = [];
    const waiters: { id: string; resolve: () => void }[] = [];
    const unsubscribe = feed.subscribe((event) => {
      delivered.push(event.id);
      for (const waiter of waiters.filter((w) => w.id === event.id)) waiter.resolve();
    });
    const until = (id: string) =>
      delivered.includes(id)
        ? Promise.resolve()
        : within(
            new Promise<void>((resolve) => waiters.push({ id, resolve })),
            5000,
            `event ${id}`,
          );
    return { feed, delivered, until, unsubscribe };
  }

  it('delivers what is written after it started, in seq order, as stored events', async () => {
    const before = row(admin.companyId);
    await db.insert(events).values(before);

    const { feed, until } = await startFeed();
    const got: StoredEvent[] = [];
    feed.subscribe((event) => got.push(event));

    const first = row(admin.companyId);
    const second = row(admin.companyId);
    await db.insert(events).values([first, second]);
    await until(second.id);

    const mine = got.filter((e) => [before.id, first.id, second.id].includes(e.id));
    expect(mine.map((e) => e.id)).toEqual([first.id, second.id]);
    expect(mine[0]!.seq).toBeLessThan(mine[1]!.seq);
    expect(mine[0]).toMatchObject({
      companyId: admin.companyId,
      type: 'task.updated',
      entityType: 'task',
      entityId: first.entityId,
      actorType: 'system',
      actorId: 'system',
      payload: first.payload,
      dispatchedAt: null,
    });
    expect(mine[0]!.occurredAt).toBeInstanceOf(Date);
  });

  it('delivers an event that commits late with a lower seq, exactly once', async () => {
    const { delivered, until } = await startFeed();
    const late = row(admin.companyId);
    const early = row(admin.companyId);

    let insertedLate!: () => void;
    const lateInserted = new Promise<void>((resolve) => (insertedLate = resolve));
    let commitLate!: () => void;
    const mayCommit = new Promise<void>((resolve) => (commitLate = resolve));
    // Takes its seq now, commits only when told to.
    const lateTransaction = db.transaction(async (tx) => {
      await tx.insert(events).values(late);
      insertedLate();
      await mayCommit;
    });
    await lateInserted;

    await db.insert(events).values(early);
    await until(early.id);
    expect(delivered).not.toContain(late.id);

    commitLate();
    await lateTransaction;
    await until(late.id);

    const seqOf = async (id: string) =>
      (await db.select({ seq: events.seq }).from(events).where(eq(events.id, id)))[0]!.seq;
    expect(await seqOf(late.id)).toBeLessThan(await seqOf(early.id));

    // Two more polls re-read the window that holds both; neither may come again.
    for (let i = 0; i < 2; i++) {
      const sentinel = row(admin.companyId);
      await db.insert(events).values(sentinel);
      await until(sentinel.id);
    }
    expect(delivered.filter((id) => id === late.id)).toHaveLength(1);
    expect(delivered.filter((id) => id === early.id)).toHaveLength(1);
  });

  it('stops delivering to a subscriber that left, and to everyone once closed', async () => {
    const { feed, delivered, until, unsubscribe } = await startFeed();
    const other: string[] = [];
    feed.subscribe((event) => other.push(event.id));

    const one = row(admin.companyId);
    await db.insert(events).values(one);
    await until(one.id);

    unsubscribe();
    const two = row(admin.companyId);
    await db.insert(events).values(two);
    await within(
      (async () => {
        while (!other.includes(two.id)) await new Promise((r) => setTimeout(r, POLL_MS));
      })(),
      5000,
      'the second subscriber',
    );
    expect(delivered).not.toContain(two.id);

    await feed.close();
    await feed.close();
    const three = row(admin.companyId);
    await db.insert(events).values(three);
    await new Promise((r) => setTimeout(r, POLL_MS * 5));
    expect(other).not.toContain(three.id);
  });

  it('never writes dispatched_at', async () => {
    // Every feed of this file (the apps' own included) has been polling this table.
    const [dispatched] = await db
      .select({ n: count() })
      .from(events)
      .where(isNotNull(events.dispatchedAt));
    expect(dispatched!.n).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// the socket
// ---------------------------------------------------------------------------------------------

describe('GET /api/v1/live', () => {
  it('closes a socket without valid credentials with 4401', async () => {
    const attempts: ConnectOptions[] = [
      {},
      { cookie: 'rr_session=nao-existe' },
      { token: 'token-que-nao-existe-0123456789' },
      { bearer: 'token-que-nao-existe-0123456789' },
      // A bad token is not rescued by a good cookie.
      { token: 'token-que-nao-existe-0123456789', cookie: cookies.member },
      { bearer: 'token-que-nao-existe-0123456789', cookie: cookies.member },
      { token: '', cookie: cookies.member },
    ];
    for (const attempt of attempts) {
      const client = await connect(base, attempt);
      client.send({ op: 'subscribe', topic: `board:${board.id}` });
      expect(await within(client.closed, 5000, JSON.stringify(attempt))).toBe(4401);
      expect(client.messages).toEqual([]);
    }
  });

  it('does not let an API token without read:all read the feed', async () => {
    const writeOnly = await created('member', '/api-tokens', {
      kind: 'personal',
      name: 'Só escrita',
      scopes: ['write:all'],
    });

    // `?token=`, the browser way: the handshake is accepted and the socket closed with 4403.
    const client = await connect(base, { token: writeOnly.token });
    client.send({ op: 'subscribe', topic: `board:${board.id}` });
    expect(await within(client.closed, 5000, '?token=')).toBe(4403);
    expect(client.messages).toEqual([]);

    // The Authorization header is checked like any other GET: the handshake itself is refused.
    await expect(connect(base, { bearer: writeOnly.token })).rejects.toThrow('403');
  });

  it('is not an HTTP endpoint and is not in the OpenAPI document', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/live',
      headers: { cookie: cookies.member },
    });
    expect(res.statusCode).toBe(404);
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths)).not.toContain('/api/v1/live');
  });

  it('sends a board member the task.moved of a move made through REST', async () => {
    const byBoard = await connect(base, { cookie: cookies.member });
    const boardTopic = `board:${board.id}`;
    expect(await byBoard.subscribe(boardTopic)).toEqual({ op: 'subscribed', topic: boardTopic });

    const personal = await created('member', '/api-tokens', { kind: 'personal', name: 'Script' });
    const byTask = await connect(base, { token: personal.token });
    const taskTopic = `task:${task.number}`;
    expect(await byTask.subscribe(taskTopic)).toEqual({ op: 'subscribed', topic: taskTopic });

    await move(task.number, doing.id);
    const stored = await lastEvent(task.id);
    expect(stored.type).toBe('task.moved');

    const event = {
      id: stored.id,
      type: 'task.moved',
      entityType: 'task',
      entityId: task.id,
      payload: stored.payload,
      occurredAt: stored.occurredAt.toISOString(),
      actor: { kind: 'user', id: manager.id },
    };
    expect((stored.payload as any).toStageId).toBe(doing.id);
    expect(await byBoard.waitFor((m) => m.op === 'event')).toEqual({
      op: 'event',
      topic: boardTopic,
      event,
    });
    expect(await byTask.waitFor((m) => m.op === 'event')).toEqual({
      op: 'event',
      topic: taskTopic,
      event,
    });

    // Accents and emoji arrive as written, and events arrive in the order they were written.
    const title = 'Revisão – ação 🚀 (versão 2) ✔';
    expect((await call('member', 'PATCH', `/tasks/${task.number}`, { title })).status).toBe(200);
    await move(task.number, backlog.id);
    await flush(byBoard, byTask);
    for (const client of [byBoard, byTask]) {
      expect(client.events().map((m) => m.event.type)).toEqual([
        'task.moved',
        'task.updated',
        'task.moved',
      ]);
      expect(client.events()[1].event.payload.after.title).toBe(title);
    }
  });

  it('says on the task topic, and only there, that its comments or files changed', async () => {
    const byBoard = await connect(base, { cookie: cookies.member });
    expect((await byBoard.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    const byTask = await connect(base, { cookie: cookies.member });
    const taskTopic = `task:${task.number}`;
    expect((await byTask.subscribe(taskTopic)).op).toBe('subscribed');

    const comment = await created('member', `/tasks/${task.number}/comments`, { body: 'Olá' });
    const body = new FormData();
    body.append('file', new Blob(['bytes'], { type: 'text/plain' }), 'nota.txt');
    const request = new Request('http://localhost/', { method: 'POST', body });
    const upload = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${task.number}/attachments`,
      headers: { cookie: cookies.member, 'content-type': request.headers.get('content-type')! },
      payload: Buffer.from(await request.arrayBuffer()),
    });
    expect(upload.statusCode).toBe(201);
    expect((await call('member', 'DELETE', `/comments/${comment.id}`)).status).toBe(204);
    await flush(byBoard, byTask);

    // Only that something changed: the text and the storage key stay on the server.
    expect(byTask.events().map((m) => [m.topic, m.event.type, m.event.payload])).toEqual([
      [taskTopic, 'comment.created', { taskId: task.id }],
      [taskTopic, 'attachment.created', { taskId: task.id }],
      [taskTopic, 'comment.deleted', { taskId: task.id }],
    ]);
    expect(byBoard.events()).toEqual([]);
  });

  it('sends board events on the board topic, also to a service token', async () => {
    const service = await created('admin', '/api-tokens', {
      kind: 'service',
      name: 'Integração',
      scopes: ['read:all'],
    });
    const client = await connect(base, { bearer: service.token });
    const topic = `board:${board.id}`;
    expect(await client.subscribe(topic)).toEqual({ op: 'subscribed', topic });

    const stage = await created('manager', `/boards/${board.id}/stages`, { name: 'Feito' });
    const message = await client.waitFor((m) => m.op === 'event');
    expect(message.topic).toBe(topic);
    expect(message.event).toMatchObject({
      type: 'board.stage_created',
      entityType: 'board',
      entityId: board.id,
      actor: { kind: 'user', id: manager.id },
    });
    expect(message.event.payload.stageId).toBe(stage.id);
    expect(Object.keys(message.event).sort()).toEqual(
      ['actor', 'entityId', 'entityType', 'id', 'occurredAt', 'payload', 'type'].sort(),
    );
  });

  it('answers a hidden topic exactly like one that does not exist, and sends nothing for it', async () => {
    const withoutTopic = ({ topic: _topic, ...rest }: any) => rest;
    for (const who of ['outsider', 'otherAdmin'] as const) {
      const client = await connect(base, { cookie: cookies[who] });
      const hidden = [`board:${board.id}`, `task:${task.number}`];
      const missing = [`board:${newId()}`, 'task:99999999'];
      const malformed = ['board:nope', `stage:${backlog.id}`, 'task:0', 'task:1e3', '', 'board:'];
      for (const topic of [...hidden, ...missing, ...malformed]) {
        // otherAdmin's own company has no task with this number either.
        const answer = await client.subscribe(topic);
        expect(answer).toEqual({ op: 'error', topic, code: 'not_found' });
        expect(withoutTopic(answer)).toEqual({ op: 'error', code: 'not_found' });
      }

      await move(task.number, doing.id);
      await move(task.number, backlog.id);
      await flush(client);
      expect(client.events()).toEqual([]);
      expect(client.isOpen()).toBe(true);
    }
  });

  it('sends a move to another board on both boards, so the card leaves the old one live', async () => {
    const support = await created('manager', '/boards', { name: 'Suporte' });
    await created('manager', `/boards/${support.id}/members`, { userId: member.id });
    const leaving = await created('manager', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Vai embora',
    });
    await flush();
    const oldBoard = await connect(base, { cookie: cookies.member });
    const newBoard = await connect(base, { cookie: cookies.member });
    expect((await oldBoard.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    expect((await newBoard.subscribe(`board:${support.id}`)).op).toBe('subscribed');

    const res = await call('member', 'POST', '/tasks/bulk', {
      numbers: [leaving.number],
      action: { kind: 'move', boardId: support.id, stageId: support.stages[0].id },
    });

    expect(res.body.changed).toEqual([leaving.number]);
    await flush(oldBoard, newBoard);
    for (const client of [oldBoard, newBoard]) {
      const moved = client.events().map((m) => m.event);
      expect(moved.map((event) => [event.type, event.payload.toBoardId])).toEqual([
        ['task.moved', support.id],
      ]);
    }
  });

  it('keeps task numbers of different companies apart', async () => {
    const theirBoard = await created('otherAdmin', '/boards', { name: 'Deles' });
    const theirTask = await created('otherAdmin', '/tasks', {
      boardId: theirBoard.id,
      projectId: otherProjectId,
      title: 'Tarefa da outra empresa',
    });
    // Numbers count per company, so both companies have this number.
    expect(theirTask.number).toBe(task.number);
    // Let the creation's own event pass before anyone subscribes.
    await flush();

    const theirs = await connect(base, { cookie: cookies.otherAdmin });
    const ours = await connect(base, { cookie: cookies.member });
    const topic = `task:${task.number}`;
    expect((await theirs.subscribe(topic)).op).toBe('subscribed');
    expect((await ours.subscribe(topic)).op).toBe('subscribed');

    await move(task.number, doing.id);
    await move(task.number, backlog.id);
    await flush(theirs, ours);
    expect(theirs.events()).toEqual([]);
    expect(ours.events().map((m) => m.event.entityId)).toEqual([task.id, task.id]);

    expect(
      (await call('otherAdmin', 'PATCH', `/tasks/${theirTask.number}`, { title: 'Mudou' })).status,
    ).toBe(200);
    await flush(theirs, ours);
    expect(theirs.events().map((m) => m.event.entityId)).toEqual([theirTask.id]);
    expect(ours.events()).toHaveLength(2);
  });

  it('checks visibility again before every send', async () => {
    const leaver = await createTestUser(db, admin, { role: 'member', name: 'Sara que Sai' });
    await created('manager', `/boards/${board.id}/members`, { userId: leaver.id });
    const client = await connect(base, { cookie: await loginAs(app, leaver) });
    expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    expect((await client.subscribe(`task:${task.number}`)).op).toBe('subscribed');

    await move(task.number, doing.id);
    await flush(client);
    expect(client.events()).toHaveLength(2);

    // No command removes a board member yet, so the row is deleted directly.
    await db
      .delete(boardMembers)
      .where(and(eq(boardMembers.boardId, board.id), eq(boardMembers.userId, leaver.id)));

    await move(task.number, backlog.id);
    await flush(client);
    expect(client.events()).toHaveLength(2);
    expect(client.isOpen()).toBe(true);
  });

  it('stops sending after unsubscribe and answers nonsense without closing', async () => {
    const client = await connect(base, { cookie: cookies.member });
    const topic = `board:${board.id}`;
    expect((await client.subscribe(topic)).op).toBe('subscribed');
    // Subscribing twice is the same as once.
    client.messages.length = 0;
    expect((await client.subscribe(topic)).op).toBe('subscribed');
    await move(task.number, doing.id);
    await flush(client);
    expect(client.events()).toHaveLength(1);

    client.send({ op: 'unsubscribe', topic });
    expect(await client.waitFor((m) => m.op === 'unsubscribed')).toEqual({
      op: 'unsubscribed',
      topic,
    });
    await move(task.number, backlog.id);
    await flush(client);
    expect(client.events()).toHaveLength(1);

    client.messages.length = 0;
    for (const nonsense of ['isto não é JSON', '[]', '{"op":"dance"}', '{"op":"subscribe"}']) {
      client.send(nonsense);
    }
    await client.roundTrip();
    expect(client.messages.slice(0, 4)).toEqual(
      Array.from({ length: 4 }, () => ({ op: 'error', code: 'bad_request' })),
    );
    expect(client.isOpen()).toBe(true);
  });

  it('refuses a session cookie that comes from another site', async () => {
    const foreign = await connect(base, { cookie: cookies.member, origin: 'https://evil.example' });
    expect(await within(foreign.closed, 5000, 'the foreign origin')).toBe(4401);

    for (const origin of [t.config.publicUrl, base.replace('ws://', 'http://')]) {
      const client = await connect(base, { cookie: cookies.member, origin });
      expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    }
    // A token is not sent by a browser on its own, so its origin does not matter.
    const personal = await created('member', '/api-tokens', { kind: 'personal', name: 'Outro' });
    const client = await connect(base, { token: personal.token, origin: 'https://evil.example' });
    expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
  });
});

describe('board access', () => {
  it('tells the people of a team ticked or unticked on a board, and nobody else, to read their boards again', async () => {
    const team = await created('admin', '/teams', { name: `Acesso ${newId()}` });
    await created('admin', `/teams/${team.id}/members`, { userId: outsider.id });
    const accessBoard = await created('admin', '/boards', { name: `Quadro ${newId()}` });
    // Sockets with no topic at all, as the app shell keeps one open on every screen.
    const inTeam = await connect(base, { cookie: cookies.outsider });
    const notInTeam = await connect(base, { cookie: cookies.member });
    const otherCompany = await connect(base, { cookie: cookies.otherAdmin });
    await flush(inTeam, notInTeam, otherCompany);
    const accessMessages = (client: Client) =>
      client.messages.filter((m) => m.op === 'access_changed');
    const before = accessMessages(inTeam).length;

    const added = await call('admin', 'POST', `/boards/${accessBoard.id}/teams`, {
      teamId: team.id,
    });
    expect(added.status).toBe(201);
    await flush(inTeam, notInTeam, otherCompany);
    expect(accessMessages(inTeam)).toEqual(
      [...Array(before + 1)].map(() => ({ op: 'access_changed' })),
    );

    const removed = await call('admin', 'DELETE', `/boards/${accessBoard.id}/teams/${team.id}`);
    expect(removed.status).toBe(204);
    await flush(inTeam, notInTeam, otherCompany);
    expect(accessMessages(inTeam)).toHaveLength(before + 2);

    expect(accessMessages(notInTeam)).toEqual([]);
    expect(accessMessages(otherCompany)).toEqual([]);
  });
});

describe('followers', () => {
  it('a follower hears the task it follows, never its board, and is told when it starts following', async () => {
    const hiddenBoard = await created('admin', '/boards', { name: `Privado ${newId()}` });
    const followed = await created('admin', '/tasks', {
      boardId: hiddenBoard.id,
      projectId,
      title: 'Seguida ao vivo',
    });
    const client = await connect(base, { cookie: cookies.outsider });
    await flush(client);
    const accessMessages = () => client.messages.filter((m) => m.op === 'access_changed');
    const before = accessMessages().length;
    const taskTopic = `task:${followed.number}`;
    const boardTopic = `board:${hiddenBoard.id}`;
    expect((await client.subscribe(taskTopic)).op).toBe('error');

    await created('admin', `/tasks/${followed.number}/followers`, { userId: outsider.id });
    await flush(client);
    expect(accessMessages()).toHaveLength(before + 1);
    client.messages.length = 0;
    expect((await client.subscribe(taskTopic)).op).toBe('subscribed');
    expect(await client.subscribe(boardTopic)).toEqual({
      op: 'error',
      topic: boardTopic,
      code: 'not_found',
    });

    const renamed = await call('admin', 'PATCH', `/tasks/${followed.number}`, { title: 'Novo' });
    expect(renamed.status).toBe(200);
    await flush(client);
    expect(client.events().map((m) => m.topic)).toEqual([taskTopic]);
  });
});

describe('revoked credentials', () => {
  it('closes the sockets of a session that logs out with 4401, and only those', async () => {
    const cookie = await loginAs(app, member);
    const first = await connect(base, { cookie });
    const second = await connect(base, { cookie });
    const otherSession = await connect(base, { cookie: cookies.member });
    for (const client of [first, second, otherSession]) {
      expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    }

    await logout(cookie);
    expect(await within(first.closed, REVOKE_WITHIN_MS, 'first socket')).toBe(4401);
    expect(await within(second.closed, REVOKE_WITHIN_MS, 'second socket')).toBe(4401);

    await flush(otherSession);
    expect(otherSession.isOpen()).toBe(true);
    expect(watcher.isOpen()).toBe(true);

    // The cookie is dead for new sockets too.
    const again = await connect(base, { cookie });
    expect(await within(again.closed, 5000, 'the dead cookie')).toBe(4401);
  });

  it('closes the sockets of a revoked API token with 4401, and only those', async () => {
    const revoked = await created('member', '/api-tokens', { kind: 'personal', name: 'Vai sair' });
    const kept = await created('member', '/api-tokens', { kind: 'personal', name: 'Fica' });
    const service = await created('admin', '/api-tokens', {
      kind: 'service',
      name: 'Serviço que sai',
      scopes: ['read:all'],
    });
    const byQuery = await connect(base, { token: revoked.token });
    const byHeader = await connect(base, { bearer: revoked.token });
    const byService = await connect(base, { token: service.token });
    const stays = await connect(base, { token: kept.token });
    for (const client of [byQuery, byHeader, byService, stays]) {
      expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    }

    expect((await call('member', 'DELETE', `/api-tokens/${revoked.id}`)).status).toBe(204);
    expect(await within(byQuery.closed, REVOKE_WITHIN_MS, 'socket by ?token=')).toBe(4401);
    expect(await within(byHeader.closed, REVOKE_WITHIN_MS, 'socket by header')).toBe(4401);
    expect((await call('admin', 'DELETE', `/api-tokens/${service.id}`)).status).toBe(204);
    expect(await within(byService.closed, REVOKE_WITHIN_MS, 'service socket')).toBe(4401);

    await flush(stays);
    expect(stays.isOpen()).toBe(true);
  });

  it('closes the socket in every api process, not only the one that revoked', async () => {
    const second = await buildTestApp({ db, live: { pollMs: POLL_MS } });
    extraApps.push(second);
    const secondBase = await listen(second);

    const cookie = await loginAs(app, member);
    const client = await connect(secondBase, { cookie });
    expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');

    // An event written through one process reaches a socket of the other.
    await move(task.number, doing.id);
    await client.waitFor((m) => m.op === 'event', 'the event from the other process');
    await move(task.number, backlog.id);

    await logout(cookie);
    expect(await within(client.closed, REVOKE_WITHIN_MS, 'socket on the other process')).toBe(4401);
  });

  it('sends play and pause to the task’s board and task topics, so cards and the timer tick', async () => {
    const number = (
      await created('manager', '/tasks', { boardId: board.id, projectId, title: 'Cronômetro' })
    ).number;
    const byBoard = await connect(base, { cookie: cookies.manager });
    const boardTopic = `board:${board.id}`;
    expect((await byBoard.subscribe(boardTopic)).op).toBe('subscribed');
    const byTask = await connect(base, { cookie: cookies.manager });
    expect((await byTask.subscribe(`task:${number}`)).op).toBe('subscribed');
    const outside = await connect(base, { cookie: cookies.outsider });
    expect((await outside.subscribe(boardTopic)).op).toBe('error');

    expect((await call('member', 'POST', `/tasks/${number}/timer/start`)).status).toBe(200);
    expect((await call('member', 'POST', `/tasks/${number}/timer/pause`)).status).toBe(200);
    await flush(byBoard, byTask, outside);

    for (const client of [byBoard, byTask]) {
      const timeEvents = client.events().filter((m) => m.event.type.startsWith('time_entry.'));
      expect(timeEvents.map((m) => m.event.type)).toEqual([
        'time_entry.started',
        'time_entry.stopped',
      ]);
      expect(timeEvents[0].event.payload.after.userId).toBe(member.id);
    }
    expect(outside.events()).toEqual([]);
  });

  it('checks every credential again on a timer, in case the event is missed', async () => {
    // A feed that never delivers anything: only the timer can notice the logout.
    const deaf: EventFeed = { subscribe: () => () => {}, close: async () => {} };
    const third = await buildTestApp({ db, live: { feed: deaf, revalidateMs: 20 } });
    extraApps.push(third);
    const thirdBase = await listen(third);

    const cookie = await loginAs(app, member);
    const token = await created('member', '/api-tokens', { kind: 'personal', name: 'Sem evento' });
    const bySession = await connect(thirdBase, { cookie });
    const byToken = await connect(thirdBase, { token: token.token });
    const stays = await connect(thirdBase, { cookie: cookies.member });
    for (const client of [bySession, byToken, stays]) {
      expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    }

    await logout(cookie);
    expect((await call('member', 'DELETE', `/api-tokens/${token.id}`)).status).toBe(204);
    expect(await within(bySession.closed, REVOKE_WITHIN_MS, 'session socket')).toBe(4401);
    expect(await within(byToken.closed, REVOKE_WITHIN_MS, 'token socket')).toBe(4401);
    await stays.roundTrip();
    expect(stays.isOpen()).toBe(true);
  });

  it('never forwards a session or token event to anyone', async () => {
    await flush(watcher);
    const types = clients.flatMap((client) => client.events().map((m) => m.event.type as string));
    expect(types.length).toBeGreaterThan(10);
    expect(
      types.filter((type) => !/^(task|board|comment|attachment|time_entry)\./.test(type)),
    ).toEqual([]);
    const everything = JSON.stringify(clients.map((client) => client.messages));
    expect(everything).not.toContain('session.');
    expect(everything).not.toContain('api_token.');
  });
});

describe('logs', () => {
  it('never writes the ?token= value', async () => {
    const lines: string[] = [];
    const logged = await buildTestApp({
      db,
      nodeEnv: 'production',
      live: { pollMs: POLL_MS },
      logStream: { write: (line) => void lines.push(line) },
    });
    extraApps.push(logged);
    const loggedBase = await listen(logged);

    const good = await created('member', '/api-tokens', { kind: 'personal', name: 'No log' });
    const bad = 'um-token-errado-que-tambem-e-segredo';
    const client = await connect(loggedBase, { token: good.token });
    expect((await client.subscribe(`board:${board.id}`)).op).toBe('subscribed');
    const refused = await connect(loggedBase, { token: bad });
    expect(await within(refused.closed, 5000, 'the bad token')).toBe(4401);
    // The same value on a plain request and on a route that does not exist.
    await logged.app.inject({ method: 'GET', url: `/api/v1/live?token=${good.token}` });
    await logged.app.inject({ method: 'GET', url: `/api/v1/nada?a=1&token=${good.token}&b=2` });
    // The server reads an encoded name as `token` too.
    await logged.app.inject({ method: 'GET', url: `/api/v1/live?%74oken=${good.token}` });
    client.ws.close();
    await client.closed;

    const log = lines.join('');
    expect(log).toContain('/api/v1/live?%74oken=[redacted]');
    expect(log).toContain('/api/v1/live?token=[redacted]');
    expect(log).toContain('/api/v1/nada?a=1&token=[redacted]&b=2');
    expect(log).not.toContain(good.token);
    expect(log).not.toContain(bad);
  });
});
