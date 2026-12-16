// The event feed: tells this process about every new row of `events`, by polling the table.
// PostgreSQL is the only server, so there is no message broker; each api process tails the table
// itself. The feed sits behind `EventFeed` so another source (Redis) can replace it later.
//
// The feed only reads. `dispatched_at` belongs to the worker and is never written here.
import { events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { asc, desc, gt, inArray } from 'drizzle-orm';

export interface EventFeed {
  /** `fn` gets every new event, lowest `seq` first within a poll. Returns the unsubscribe. */
  subscribe(fn: (event: StoredEvent) => void): () => void;
  /** Stops polling and waits for the poll in flight. Nothing is delivered afterwards. */
  close(): Promise<void>;
}

export type PollingEventFeedOptions = {
  /** Pause between polls. Default 250 ms. */
  pollMs?: number;
  /** Told about a failed poll (it is tried again) and about a subscriber that threw. */
  onError?: (error: unknown) => void;
};

export type PollingEventFeed = EventFeed & {
  /** Resolves once the starting point is known: events written after it are delivered. */
  started: Promise<void>;
};

/**
 * `seq` is insert order, and a transaction can commit after one that inserted later. So every
 * poll reads this many `seq` values back from the highest one seen, and skips what it already
 * delivered. An event that commits more than this far behind is missed.
 */
const WINDOW = 500;
/**
 * The most rows one poll reads; the next goes on from there. More than `WINDOW`, so there is always
 * something new among them. A restored backup can bring a million events at once.
 */
const POLL_LIMIT = 4 * WINDOW;
/** How many delivered ids are remembered. Far more than a window can hold. */
const REMEMBERED = 5000;

/**
 * Polls `events` on `db`. Starts at the current end of the table: rows committed before the
 * first poll are not delivered. Delivery is at most once per feed and has no memory across
 * restarts; whoever needs every event uses the worker's outbox instead.
 */
export function createPollingEventFeed(
  db: Db,
  opts: PollingEventFeedOptions = {},
): PollingEventFeed {
  const pollMs = opts.pollMs ?? 250;
  const onError = opts.onError ?? (() => {});
  const subscribers = new Set<(event: StoredEvent) => void>();

  /** The highest `seq` seen. */
  let cursor = 0;
  const delivered = new Set<string>();
  const deliveredOrder: string[] = [];
  const remember = (id: string) => {
    delivered.add(id);
    deliveredOrder.push(id);
    if (deliveredOrder.length > REMEMBERED) delivered.delete(deliveredOrder.shift()!);
  };

  let closed = false;
  let wake: (() => void) | undefined;
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  /** What is already there counts as delivered; only the `WINDOW` newest could come up again. */
  async function findStart(): Promise<void> {
    const newest = await db
      .select({ id: events.id, seq: events.seq })
      .from(events)
      .orderBy(desc(events.seq))
      .limit(WINDOW);
    for (const row of newest.reverse()) {
      remember(row.id);
      cursor = Math.max(cursor, row.seq);
    }
  }

  async function poll(): Promise<void> {
    const recent = await db
      .select({ id: events.id, seq: events.seq })
      .from(events)
      .where(gt(events.seq, Math.max(0, cursor - WINDOW)))
      .orderBy(asc(events.seq))
      .limit(POLL_LIMIT);
    const fresh = recent.filter((row) => !delivered.has(row.id));

    for (let i = 0; i < fresh.length && !closed; i += WINDOW) {
      const ids = fresh.slice(i, i + WINDOW).map((row) => row.id);
      const rows = (await db
        .select()
        .from(events)
        .where(inArray(events.id, ids))
        .orderBy(asc(events.seq))) as StoredEvent[];
      for (const event of rows) {
        if (closed) return;
        remember(event.id);
        cursor = Math.max(cursor, event.seq);
        for (const fn of [...subscribers]) {
          if (!subscribers.has(fn)) continue;
          try {
            fn(event);
          } catch (error) {
            onError(error);
          }
        }
      }
    }
  }

  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => (markStarted = resolve));

  const loop = (async () => {
    let ready = false;
    while (!closed) {
      try {
        if (ready) {
          await poll();
        } else {
          await findStart();
          ready = true;
          markStarted();
        }
      } catch (error) {
        if (!closed) onError(error);
      }
      if (!closed) await pause(pollMs);
    }
    // Nobody waits forever on a feed that was closed before it could start.
    markStarted();
  })();

  return {
    started,
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
    async close() {
      closed = true;
      subscribers.clear();
      wake?.();
      await loop;
    },
  };
}
