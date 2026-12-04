// The relay's fan-out cost: with everyone signed in on the `company` topic, an event must not cost
// one visibility query per connected person (docs/reports/2026-12-03-scale-simulation.md, E).
import { boardMembers, boards, boardStages, tasks, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId, type Actor, type StoredEvent } from '@rr/shared';
import { userActor } from '../commands/users.js';
import { createTestUser, seedCompany, type TestUser } from '../test/helpers.js';
import type { EventFeed } from './feed.js';
import { createRelay, type LiveConnection, type ServerMessage } from './relay.js';

let db: Db;
let drop: () => Promise<void>;

/** A feed the test pushes events into, instead of polling the table. */
function manualFeed(): EventFeed & { push(event: StoredEvent): void } {
  const listeners = new Set<(event: StoredEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      listeners.clear();
    },
    push(event) {
      for (const listener of listeners) listener(event);
    },
  };
}

/** A fake socket that keeps what it was sent. */
function fakeConnection(actor: Actor, index: number): LiveConnection & { sent: ServerMessage[] } {
  const sent: ServerMessage[] = [];
  return {
    actor,
    credential: { kind: 'session', id: `fan-out-session-${index}` },
    sent,
    send: (message) => sent.push(message),
    close() {},
    revalidate: async () => actor,
  };
}

/** Counts the statements sent to PostgreSQL while `action` runs. */
async function countQueries(action: () => Promise<void>): Promise<number> {
  const pool = db.$client;
  const original = pool.query;
  let count = 0;
  pool.query = ((...args: Parameters<typeof original>) => {
    count++;
    return (original as (...a: unknown[]) => unknown).apply(pool, args);
  }) as typeof original;
  try {
    await action();
  } finally {
    pool.query = original;
  }
  return count;
}

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop?.();
});

test('a task event reaches who sees the task in a few queries, however many people are connected', async () => {
  const { company, admin } = await seedCompany(db);
  const people: TestUser[] = [];
  for (let index = 0; index < 12; index++) people.push(await createTestUser(db, admin));
  const onBoard = people.slice(0, 6);
  const boardId = newId();
  const stageId = newId();
  const taskId = newId();
  await db.insert(boards).values({ id: boardId, companyId: company.id, name: 'Produção' });
  await db
    .insert(boardStages)
    .values({ id: stageId, companyId: company.id, boardId, name: 'A fazer', position: 'a0' });
  await db.insert(tasks).values({
    id: taskId,
    companyId: company.id,
    number: 1,
    title: 'Mover',
    boardId,
    stageId,
    position: 'a0',
  });
  for (const person of onBoard) {
    await db.insert(boardMembers).values({ boardId, userId: person.id, companyId: company.id });
  }
  const feed = manualFeed();
  const relay = createRelay({ db, feed });
  const connections = people.map((person, index) => fakeConnection(userActor(person), index));
  for (const connection of connections) {
    relay.add(connection);
    await relay.subscribe(connection, 'company');
  }
  const event: StoredEvent = {
    id: newId(),
    seq: 1,
    companyId: company.id,
    type: 'task.updated',
    entityType: 'task',
    entityId: taskId,
    actorType: 'user',
    actorId: admin.id,
    causationId: null,
    payload: {},
    occurredAt: new Date(),
    dispatchedAt: null,
  };

  const queries = await countQueries(async () => {
    feed.push(event);
    await relay.close();
  });

  const heard = connections.filter((connection) =>
    connection.sent.some((message) => message.op === 'event' && message.event.id === event.id),
  );
  expect(heard.map((connection) => connection.actor.id).sort()).toEqual(
    onBoard.map((person) => person.id).sort(),
  );
  expect(queries).toBeLessThan(5);
});
