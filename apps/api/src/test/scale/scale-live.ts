// The live updates' fan-out at scale: every signed-in person holds one socket on the `company`
// topic (relay.ts, company-topic.ts), and who of them may hear each event is checked before it is
// sent. This drives the real relay with a hand-fed event feed and one fake socket per person, and
// times how long it takes to get a batch of real task events through.
import { events, type Db } from '@rr/db';
import type { Actor, StoredEvent } from '@rr/shared';
import { desc, inArray } from 'drizzle-orm';
import { userActor } from '../../commands/users.js';
import type { EventFeed } from '../../realtime/feed.js';
import { createRelay, type LiveConnection, type ServerMessage } from '../../realtime/relay.js';

export type FanOutResult = {
  connections: number;
  events: number;
  totalMs: number;
  msPerEvent: number;
  /** Messages sent to sockets, all events together. */
  messagesSent: number;
};

/** A feed the caller pushes events into, instead of polling the table. */
function manualFeed(): EventFeed & { push(event: StoredEvent): void } {
  const subscribers = new Set<(event: StoredEvent) => void>();
  return {
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    async close() {
      subscribers.clear();
    },
    push(event) {
      for (const fn of subscribers) fn(event);
    },
  };
}

/**
 * Connects every active person of the company to the `company` topic, pushes the newest
 * `eventCount` task events (moves, comments, timers) and waits until a final catalogue event,
 * which needs no check, has reached every socket: by then the relay has handled all of them.
 */
export async function measureFanOut(
  db: Db,
  companyId: string,
  eventCount: number,
): Promise<FanOutResult> {
  const people = await db.$client.query<{ id: string; role: NonNullable<Actor['role']> }>(
    `SELECT id, role::text AS role FROM users WHERE company_id = $1 AND is_active AND NOT is_bot`,
    [companyId],
  );
  const feed = manualFeed();
  const relay = createRelay({ db, feed });
  let messagesSent = 0;
  let sentinelsSeen = 0;
  let allSentinelsSeen!: () => void;
  const finished = new Promise<void>((resolve) => (allSentinelsSeen = resolve));
  const connections: LiveConnection[] = people.rows.map((person, index) => {
    const actor = userActor({ id: person.id, companyId, role: person.role });
    return {
      actor,
      credential: { kind: 'session', id: `simulated-session-${index}` },
      send(message: ServerMessage) {
        messagesSent++;
        if (message.op === 'event' && message.event.type === 'tag.updated') {
          sentinelsSeen++;
          if (sentinelsSeen === people.rows.length) allSentinelsSeen();
        }
      },
      close() {},
      revalidate: async () => actor,
    };
  });
  for (const connection of connections) {
    relay.add(connection);
    await relay.subscribe(connection, 'company');
  }

  const recent = (await db
    .select()
    .from(events)
    .where(inArray(events.type, ['task.moved', 'comment.created', 'time_entry.started']))
    .orderBy(desc(events.seq))
    .limit(eventCount)) as StoredEvent[];
  const sentinel: StoredEvent = {
    ...recent[0]!,
    id: 'SIMULATEDSENTINEL000000000',
    type: 'tag.updated',
    entityType: 'tag',
    payload: {},
  };

  const started = performance.now();
  for (const event of recent) feed.push(event);
  feed.push(sentinel);
  await finished;
  const totalMs = performance.now() - started;
  await relay.close();
  for (const connection of connections) relay.remove(connection);
  return {
    connections: connections.length,
    events: recent.length,
    totalMs: Math.round(totalMs),
    msPerEvent: Math.round((totalMs / recent.length) * 10) / 10,
    messagesSent: messagesSent - connections.length,
  };
}
