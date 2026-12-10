// Raw inserts on purpose: the commands that write events live in apps/api, which the worker does
// not depend on. The dispatcher only needs `events` rows (and the company they point to).
//
// Nothing here waits for real seconds: the dispatcher's sleeps are injected (`recordingSleep`
// notes the delay that was asked for and waits 2 ms instead), and so is its clock.
import { setTimeout as delay } from 'node:timers/promises';
import { companies, events, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId, type StoredEvent } from '@rr/shared';
import { asc, inArray, isNull, sql } from 'drizzle-orm';
import {
  outboxLockName,
  runDispatcher,
  type DispatcherLogger,
  type DispatcherOptions,
  type EventHandler,
} from './outbox.js';

const POLL_MS = 7;
const LOCK_RETRY_MS = 11;
const DISPATCH_TIME = new Date('2026-11-27T12:00:00.000Z');

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
let lockName: string;

/** Every dispatcher a test started, so afterEach can stop the ones still running. */
const running: { stop(): Promise<void> }[] = [];

const silent: DispatcherLogger = { info() {}, warn() {}, error() {} };

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  companyId = newId();
  await db.insert(companies).values({ id: companyId, name: 'Ação Ltda', timezone: 'UTC' });
  const [row] = await rows<{ name: string }>(sql`SELECT current_database() AS name`);
  lockName = outboxLockName(row!.name);
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((dispatcher) => dispatcher.stop()));
  expect(await lockHolder()).toBeNull();
  // Leftovers of one test must not reach the next one's handlers.
  await db.update(events).set({ dispatchedAt: new Date() }).where(isNull(events.dispatchedAt));
});

afterAll(async () => {
  await drop();
});

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  const { rows: result } = await db.execute(query);
  return result as unknown as T[];
}

/** The PostgreSQL backend pid that holds the outbox lock, or null. */
async function lockHolder(): Promise<number | null> {
  const [row] = await rows<{ holder: number | null }>(
    sql`SELECT (SELECT pid FROM pg_locks WHERE locktype='advisory' AND granted AND classid::bigint=((hashtextextended(${lockName},0)>>32)&4294967295) AND objid::bigint=(hashtextextended(${lockName},0)&4294967295) AND objsubid=1 LIMIT 1) AS holder`,
  );
  return row!.holder;
}

/**
 * Inserts `count` undispatched events and returns their ids in `seq` order. `actorType` says who
 * wrote them: `importer` for the Runrun.it import, anything else for live work.
 */
async function addEvents(count: number, actorType = 'system'): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = newId();
    await db.insert(events).values({
      id,
      companyId,
      type: 'client.created',
      entityType: 'client',
      entityId: newId(),
      actorType,
      actorId: actorType,
      payload: { after: { name: `Revisão – ação 🚀 ${i}`, isActive: true } },
      occurredAt: new Date('2026-11-27T10:00:00.000Z'),
    });
    ids.push(id);
  }
  return ids;
}

async function stored(ids: string[]) {
  return db.select().from(events).where(inArray(events.id, ids)).orderBy(asc(events.seq));
}

async function dispatchedIds(ids: string[]): Promise<string[]> {
  return (await stored(ids)).filter((row) => row.dispatchedAt !== null).map((row) => row.id);
}

function recordingSleep() {
  const asked: number[] = [];
  const sleep = async (ms: number, signal: AbortSignal) => {
    asked.push(ms);
    await delay(2, undefined, { signal }).catch(() => undefined);
  };
  return { asked, sleep };
}

function start(handlers: EventHandler[], overrides: Partial<DispatcherOptions> = {}) {
  const controller = new AbortController();
  const { asked, sleep } = recordingSleep();
  const done = runDispatcher({
    db,
    handlers,
    pollMs: POLL_MS,
    lockRetryMs: LOCK_RETRY_MS,
    now: () => DISPATCH_TIME,
    sleep,
    logger: silent,
    signal: controller.signal,
    ...overrides,
  });
  const dispatcher = {
    controller,
    done,
    /** The delays the dispatcher asked for, in order. */
    asked,
    async stop() {
      controller.abort();
      await done;
    },
  };
  running.push(dispatcher);
  return dispatcher;
}

/** A handler that writes down the id of every event it is given. */
function recorder(name = 'recorder') {
  const seen: string[] = [];
  const handler: EventHandler = {
    name,
    async handle(event) {
      seen.push(event.id);
    },
  };
  return { seen, handler };
}

const soon = { timeout: 10_000, interval: 5 };

test('dispatches events in seq order, hands them to every handler and marks them', async () => {
  const ids = await addEvents(3);
  const before = await stored(ids);
  const calls: string[] = [];
  const received: StoredEvent[] = [];
  const first: EventHandler = {
    name: 'first',
    async handle(event) {
      calls.push(`first:${event.id}`);
      received.push(event);
    },
  };
  const second: EventHandler = {
    name: 'second',
    async handle(event) {
      calls.push(`second:${event.id}`);
    },
  };

  start([first, second]);

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(calls).toEqual(ids.flatMap((id) => [`first:${id}`, `second:${id}`]));
  expect(received[0]).toMatchObject({
    id: ids[0],
    seq: before[0]!.seq,
    companyId,
    type: 'client.created',
    entityType: 'client',
    actorType: 'system',
    actorId: 'system',
    causationId: null,
    payload: { after: { name: 'Revisão – ação 🚀 0', isActive: true } },
    occurredAt: new Date('2026-11-27T10:00:00.000Z'),
    dispatchedAt: null,
  });
  // Only `dispatched_at` changed, and it came from the injected clock.
  expect(await stored(ids)).toEqual(before.map((row) => ({ ...row, dispatchedAt: DISPATCH_TIME })));
});

test('an event that arrives later is picked up by the next poll', async () => {
  const { seen, handler } = recorder();
  const dispatcher = start([handler]);
  await vi.waitFor(() => expect(dispatcher.asked).toContain(POLL_MS), soon);

  const ids = await addEvents(2);

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(seen).toEqual(ids);
});

test('more events than one batch are all dispatched, in order', async () => {
  const ids = await addEvents(5);
  const { seen, handler } = recorder();

  start([handler], { batchSize: 2 });

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(seen).toEqual(ids);
});

// Owner's report (2026-12-08): during a Runrun.it import, comments and urgent tasks made no
// notification for an hour. They waited behind 23,000 events of imported tasks, which make no
// notifications. Live events now go first; the import's events follow, each kind in `seq` order.
test('live events are dispatched before import events written earlier, each in seq order', async () => {
  const imported = await addEvents(3, 'importer');
  const live = await addEvents(2, 'user');
  const { seen, handler } = recorder();

  start([handler], { batchSize: 2 });

  await vi.waitFor(
    async () => expect(await dispatchedIds([...imported, ...live])).toHaveLength(5),
    soon,
  );
  expect(seen).toEqual([...live, ...imported]);
});

test('a live event that arrives during an import backlog overtakes the import events left', async () => {
  const imported = await addEvents(6, 'importer');
  const seen: string[] = [];
  let live: string[] = [];
  const handler: EventHandler = {
    name: 'adds-live-work',
    async handle(event) {
      seen.push(event.id);
      // Someone comments while the first import event is being handled.
      if (seen.length === 1) live = await addEvents(1, 'user');
    },
  };

  start([handler], { batchSize: 2 });

  await vi.waitFor(
    async () => expect(await dispatchedIds([...imported, ...live])).toHaveLength(7),
    soon,
  );
  // At most the rest of the batch in hand goes before it, never the whole backlog.
  expect(seen.indexOf(live[0]!)).toBeLessThanOrEqual(2);
  expect(seen.filter((id) => imported.includes(id))).toEqual(imported);
});

// Production, 2026-12-09: 140,000 imported events waited, and each cost a transaction of its own
// (claim, two lock checks, mark, commit). The importer's events, which make no notifications, are
// now claimed and marked in groups; handlers still get them one at a time, in order.
test("the importer's events are marked a group at a time, live events one at a time", async () => {
  const imported = await addEvents(7, 'importer');
  const live = await addEvents(2, 'user');
  const { seen, handler } = recorder();
  let marks = 0;

  start([handler], {
    importGroupSize: 3,
    now: () => {
      marks++;
      return DISPATCH_TIME;
    },
  });

  await vi.waitFor(
    async () => expect(await dispatchedIds([...live, ...imported])).toHaveLength(9),
    soon,
  );
  expect(seen).toEqual([...live, ...imported]);
  // Two live events, then the seven imported ones in groups of 3, 3 and 1.
  expect(marks).toBe(2 + 3);
});

test('an import event that fails mid-group: those before it are marked, it is retried, none after it is handed over first', async () => {
  const ids = await addEvents(5, 'importer');
  const [a, b, c, d, e] = ids as [string, string, string, string, string];
  const attempts: string[] = [];
  const markedAtAttempt: string[][] = [];
  let failuresLeft = 2;
  const flaky: EventHandler = {
    name: 'flaky',
    async handle(event) {
      attempts.push(event.id);
      if (event.id !== c) return;
      markedAtAttempt.push(await dispatchedIds(ids));
      if (failuresLeft-- > 0) throw new Error('falhou');
    },
  };

  const dispatcher = start([flaky], { importGroupSize: 10 });

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(attempts).toEqual([a, b, c, c, c, d, e]);
  // The first attempt ran inside the group, before anything was marked; then a and b were.
  expect(markedAtAttempt).toEqual([[], [a, b], [a, b]]);
  expect(dispatcher.asked.filter((ms) => ms >= 1000)).toEqual([1000, 2000]);
});

test('a worker that dies mid-group loses nothing: the unmarked events of the group are handed over again, in order', async () => {
  const ids = await addEvents(5, 'importer');
  const [a, b, c, d, e] = ids as [string, string, string, string, string];
  const firstRun: string[] = [];
  let release!: () => void;
  const stuck = new Promise<void>((resolve) => (release = resolve));
  const dying: EventHandler = {
    name: 'dying',
    async handle(event) {
      firstRun.push(event.id);
      // Hangs on `c`, before the group is marked, like a worker whose machine froze.
      if (event.id === c) await stuck;
    },
  };
  const complaints: string[] = [];
  const logger = {
    ...silent,
    warn: (message: string) => void complaints.push(message),
    error: (message: string) => void complaints.push(message),
  };
  start([dying], { importGroupSize: 10, logger });
  await vi.waitFor(() => expect(firstRun).toEqual([a, b, c]), soon);

  // The worker process dies: its connection closes and the lock goes with it.
  await db.execute(sql`SELECT pg_terminate_backend(${await lockHolder()})`);
  expect(await dispatchedIds(ids)).toEqual([]);
  const { seen, handler } = recorder('standby');
  start([handler], { importGroupSize: 10 });

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(seen).toEqual([a, b, c, d, e]);

  // The first worker comes back to life: it hands over no more of its group, since its lock is gone.
  release();
  await vi.waitFor(() => expect(complaints).not.toEqual([]), soon);
  expect(firstRun).toEqual([a, b, c]);
});

test('a stop request mid-group marks the import events already handled and hands over no more', async () => {
  const ids = await addEvents(5, 'importer');
  const [a, b] = ids as [string, string];
  const seen: string[] = [];
  const stopping = new AbortController();
  const handler: EventHandler = {
    name: 'stops-at-b',
    async handle(event) {
      seen.push(event.id);
      if (event.id === b) stopping.abort();
    },
  };

  await start([handler], { signal: stopping.signal, importGroupSize: 10 }).done;

  expect(seen).toEqual([a, b]);
  expect(await dispatchedIds(ids)).toEqual([a, b]);
  expect(await lockHolder()).toBeNull();
});

test('a handler that fails twice then succeeds: delivered, marked once it succeeded, nothing overtakes it', async () => {
  const [a, b, c] = (await addEvents(3)) as [string, string, string];
  const attempts: string[] = [];
  const markedAtAttempt: string[][] = [];
  let failuresLeft = 2;
  const flaky: EventHandler = {
    name: 'flaky',
    async handle(event) {
      attempts.push(event.id);
      if (event.id !== b) return;
      markedAtAttempt.push(await dispatchedIds([a, b, c]));
      if (failuresLeft-- > 0) throw new Error('falhou');
    },
  };

  const dispatcher = start([flaky]);

  await vi.waitFor(async () => expect(await dispatchedIds([a, b, c])).toEqual([a, b, c]), soon);
  // `c` was never handed over while `b` was failing.
  expect(attempts).toEqual([a, b, b, b, c]);
  // On each of the three attempts at `b`, only `a` was marked.
  expect(markedAtAttempt).toEqual([[a], [a], [a]]);
  // 1 s, then 2 s.
  expect(dispatcher.asked.filter((ms) => ms >= 1000)).toEqual([1000, 2000]);
});

test('the back-off doubles from 1 s to 30 s and starts again after a success', async () => {
  const [a, b] = (await addEvents(2)) as [string, string];
  const failuresLeft = new Map([
    [a, 7],
    [b, 1],
  ]);
  const flaky: EventHandler = {
    name: 'flaky',
    async handle(event) {
      const left = failuresLeft.get(event.id) ?? 0;
      failuresLeft.set(event.id, left - 1);
      if (left > 0) throw new Error('falhou');
    },
  };

  const dispatcher = start([flaky]);

  await vi.waitFor(async () => expect(await dispatchedIds([a, b])).toEqual([a, b]), soon);
  expect(dispatcher.asked.filter((ms) => ms >= 1000)).toEqual([
    1000, 2000, 4000, 8000, 16000, 30000, 30000, 1000,
  ]);
});

test('when a later handler fails, the event is retried from the first handler', async () => {
  const [a] = (await addEvents(1)) as [string];
  const calls: string[] = [];
  let failuresLeft = 1;
  const first: EventHandler = {
    name: 'first',
    async handle() {
      calls.push('first');
    },
  };
  const second: EventHandler = {
    name: 'second',
    async handle() {
      calls.push('second');
      if (failuresLeft-- > 0) throw new Error('falhou');
    },
  };

  start([first, second]);

  await vi.waitFor(async () => expect(await dispatchedIds([a])).toEqual([a]), soon);
  expect(calls).toEqual(['first', 'second', 'first', 'second']);
});

test('a crash mid-batch loses nothing: after a restart the rest is delivered, none skipped', async () => {
  const ids = await addEvents(5);
  const [a, b, c, d, e] = ids as [string, string, string, string, string];
  const firstRun: string[] = [];
  const crashed = new AbortController();
  const crashing: EventHandler = {
    name: 'crashing',
    async handle(event) {
      firstRun.push(event.id);
      if (event.id === c) {
        // The worker dies after the handler's work but before the event is marked.
        crashed.abort();
        throw new Error('morreu');
      }
    },
  };

  await start([crashing], { signal: crashed.signal }).done;

  expect(firstRun).toEqual([a, b, c]);
  expect(await dispatchedIds(ids)).toEqual([a, b]);
  expect(await lockHolder()).toBeNull();

  const { seen, handler } = recorder();
  start([handler]);

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  // `c` twice (at least once), everything else once, nothing out of order.
  expect([...firstRun, ...seen]).toEqual([a, b, c, c, d, e]);
});

test('a stop request lets the event in flight finish and be marked, then stops', async () => {
  const ids = await addEvents(3);
  const [a, b] = ids as [string, string, string];
  const seen: string[] = [];
  const stopping = new AbortController();
  const handler: EventHandler = {
    name: 'stops-at-b',
    async handle(event) {
      seen.push(event.id);
      if (event.id === b) stopping.abort();
    },
  };

  await start([handler], { signal: stopping.signal }).done;

  expect(seen).toEqual([a, b]);
  expect(await dispatchedIds(ids)).toEqual([a, b]);
  expect(await lockHolder()).toBeNull();
});

test('an already aborted signal returns at once without taking the lock', async () => {
  const ids = await addEvents(1);
  const { seen, handler } = recorder();

  await start([handler], { signal: AbortSignal.abort() }).done;

  expect(seen).toEqual([]);
  expect(await dispatchedIds(ids)).toEqual([]);
});

test('two dispatchers on one database: only the lock holder dispatches; the other takes over when it stops', async () => {
  const active = recorder('active');
  const standby = recorder('standby');
  const first = start([active.handler]);
  await vi.waitFor(async () => expect(await lockHolder()).not.toBeNull(), soon);
  const holder = await lockHolder();

  const second = start([standby.handler]);
  // The second one asked for the lock, did not get it and waits to ask again.
  await vi.waitFor(() => expect(second.asked).toContain(LOCK_RETRY_MS), soon);

  const ids = await addEvents(4);
  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(active.seen).toEqual(ids);
  expect(standby.seen).toEqual([]);
  expect(await lockHolder()).toBe(holder);
  expect(second.asked.every((ms) => ms === LOCK_RETRY_MS)).toBe(true);

  await first.stop();
  const later = await addEvents(2);
  await vi.waitFor(async () => expect(await dispatchedIds(later)).toEqual(later), soon);
  expect(standby.seen).toEqual(later);
  expect(active.seen).toEqual(ids);
});

test('the lock dies with its connection: a standby worker takes over and nothing is skipped', async () => {
  const ids = await addEvents(6);
  const [a, b, c] = ids as [string, string, string];
  const firstSeen: string[] = [];
  let release!: () => void;
  const stuck = new Promise<void>((resolve) => (release = resolve));
  const dying: EventHandler = {
    name: 'dying',
    async handle(event) {
      firstSeen.push(event.id);
      // Hangs on `c`, like a worker whose machine froze.
      if (event.id === c) await stuck;
    },
  };
  start([dying]);
  await vi.waitFor(() => expect(firstSeen).toEqual([a, b, c]), soon);
  const holder = await lockHolder();
  expect(holder).not.toBeNull();

  const standby = recorder('standby');
  start([standby.handler]);

  // What PostgreSQL does when a worker process dies: its connection closes, the lock goes with it.
  await db.execute(sql`SELECT pg_terminate_backend(${holder})`);

  await vi.waitFor(async () => expect(await dispatchedIds(ids)).toEqual(ids), soon);
  expect(standby.seen).toEqual(ids.slice(2));

  // The first worker comes back to life: it finds its lock gone and dispatches nothing more.
  release();
  const later = await addEvents(2);
  await vi.waitFor(async () => expect(await dispatchedIds(later)).toEqual(later), soon);
  expect(firstSeen).toEqual([a, b, c]);
  expect(standby.seen).toEqual([...ids.slice(2), ...later]);
  expect(await lockHolder()).not.toBe(holder);
});

test('the lock name is per database and at most 64 characters', () => {
  expect(outboxLockName('rr')).toBe('rr_outbox:rr');
  expect(outboxLockName('rr')).not.toBe(outboxLockName('rr_staging'));
  const long = outboxLockName('d'.repeat(64));
  expect(long.length).toBeLessThanOrEqual(64);
  expect(long).not.toBe(outboxLockName('d'.repeat(63)));
});
