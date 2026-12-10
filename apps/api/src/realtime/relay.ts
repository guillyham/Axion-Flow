// The relay: takes events from the feed and sends each one to the connections that subscribed to
// its topics and may see it.
//
// - Topics: `board:<board id>` gets the board's own events (`board.*`) and the events of its tasks
//   (`task.*`); `task:<number>` gets the events of that task, and those of its comments and files
//   (`comment.*`, `attachment.*`) with only `{ taskId }` as payload: the task screen reloads
//   them, and the text or the storage key never travels. A task moved to another board
//   (`task.moved` with board ids) goes to both boards. No other event is sent on these, whatever its
//   type.
// - `company` (company-topic.ts) gets every change in the company the subscriber may see, payload
//   left out, so every open screen of the web app reloads what changed (the web app subscribes
//   only to this one; `board:` and `task:` stay for API clients).
// - Time (`time_entry.*`, spec §15): play, pause and adjustments go to the task's board topic and its
//   task topic, whole (who, when, how long: nothing secret), so cards and the task screen tick and
//   update in every browser. A pause by a switch names the task played instead only to who sees
//   it, as a clone names the task it was cloned from (named-task.ts).
// - Notifications (spec §26) need no topic: a `notification.created` goes to every connection of
//   its recipient, as `{ op: 'notification', notification }`, while they still see its task.
// - Visibility is asked again for every recipient of every event, so someone who lost access
//   stops receiving at once, without being told. It is asked once per event for everyone
//   listening (audience.ts: `actorsWhoSeeTask` / `actorsWhoSeeBoard`), not once per person. A
//   check that fails (database down) sends nothing.
// - Permission profiles (spec §23): a profile changed or deleted, or someone bound to another
//   one, sends `{ op: 'permissions_changed' }` (nothing else) to every connection of the company,
//   so open screens read the person's permissions again; the server already checks the new ones.
// - Board access (access-changes.ts): a team ticked or unticked on a board, someone added to or
//   taken off a board or a team, a board or a team deleted sends `{ op: 'access_changed' }`
//   (nothing else) to every connection of the people concerned, so a board they gained appears
//   and one they lost disappears. The `board.*` ones also go to the board's topic as usual.
// - `session.revoked` / `api_token.revoked` close the connections of that session or token with
//   4401. Every api process tails the table, so every process closes its own. They are never
//   sent to anyone. As a safety net every connection's credential is looked up again on a timer.
// - A person deactivated or moved to another profile (`user.updated`, `user.profile_assigned`)
//   has their sessions ended by the same command, which closes those sockets as above; their
//   other connections (API tokens, profile pairs) are looked up again at once rather than at the
//   next timer, so they close, or act with the new role, straight away.
import { canSee, notifications, type Db } from '@rr/db';
import type { Actor, EventPayload, NotificationResponse, StoredEvent } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { notificationResponses } from '../routes/notifications.js';
import { ACCESS_EVENTS, EVERYONE, peopleWhoseAccessChanged } from './access-changes.js';
import type { Audience } from './audience.js';
import { COMPANY_TOPIC, companyDelivery, type LiveEventSubject } from './company-topic.js';
import type { EventFeed } from './feed.js';
import { deliveriesOf } from './named-task.js';
import { taskOfCommentOrFile, taskOfTimeEntry } from './task-of-event.js';
import { canSubscribe, topicsOf } from './topics.js';

/** The close code for "log in again": no credentials, or credentials that stopped working. */
export const CLOSE_UNAUTHENTICATED = 4401;

/** How many topics one connection can hold. */
export const MAX_SUBSCRIPTIONS = 100;

/** An event as a client gets it. */
export type LiveEvent = {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  payload: unknown;
  /** ISO 8601 UTC. */
  occurredAt: string;
  actor: { kind: string; id: string };
  /** On the `company` topic only: which task and boards the event is about. */
  subject?: LiveEventSubject;
};

export type ClientMessage =
  { op: 'subscribe'; topic: string } | { op: 'unsubscribe'; topic: string };

export type ServerMessage =
  | { op: 'subscribed'; topic: string }
  | { op: 'unsubscribed'; topic: string }
  /** `not_found`: no such topic, or one the actor cannot see. `limit`: too many subscriptions. */
  | { op: 'error'; topic: string; code: 'not_found' | 'limit' }
  /** The message was not a subscribe or unsubscribe with a topic. */
  | { op: 'error'; code: 'bad_request' }
  | { op: 'event'; topic: string; event: LiveEvent }
  /** A new notification for the connection's person, as `GET /notifications` lists it. */
  | { op: 'notification'; notification: NotificationResponse }
  /** Someone's permission profile changed: read `/auth/me` (and the profiles) again. */
  | { op: 'permissions_changed' }
  /** The person may have gained or lost a board: read the boards again (access-changes.ts). */
  | { op: 'access_changed' };

/** The session or API token a connection authenticated with, by its id. */
export type LiveCredential = { kind: 'session' | 'api_token'; id: string };

/** One open socket, as the relay sees it. */
export type LiveConnection = {
  /** Who the connection acts as. The relay replaces it when the credential is looked up again. */
  actor: Actor;
  credential: LiveCredential;
  send(message: ServerMessage): void;
  close(code: number, reason: string): void;
  /** Looks the credential up again: the actor now, or null when it no longer works. */
  revalidate(): Promise<Actor | null>;
};

export type SubscribeResult = 'subscribed' | 'not_found' | 'limit';

export type Relay = {
  /** Starts watching the connection's credential. Call `remove` when the socket closes. */
  add(connection: LiveConnection): void;
  remove(connection: LiveConnection): void;
  /** `not_found` for a topic that does not exist, is malformed, or that the actor cannot see. */
  subscribe(connection: LiveConnection, topic: string): Promise<SubscribeResult>;
  unsubscribe(connection: LiveConnection, topic: string): void;
  /** Stops listening to the feed and the timer. Does not close the feed or the sockets. */
  close(): Promise<void>;
};

export type RelayOptions = {
  db: Db;
  feed: EventFeed;
  /** How often every credential is looked up again. Default 60 s. */
  revalidateMs?: number;
  onError?: (error: unknown) => void;
};

/** Events after which the person's own connections are looked up again at once. */
const IDENTITY_EVENTS = new Set(['user.updated', 'user.profile_assigned']);

/** Events after which open screens read permissions again (spec §23: no logout needed). */
const PERMISSION_EVENTS = new Set([
  'permission_profile.updated',
  'permission_profile.deleted',
  'user.profile_assigned',
]);

/**
 * The payload a live message carries. A share's note is for its receivers (their bell entry, which
 * the worker writes from the stored event), not for everyone on the task's or board's topic.
 */
function livePayload(event: StoredEvent): unknown {
  if (event.type !== 'task.shared') return event.payload;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const { note: _note, ...after } = (payload.after ?? {}) as Record<string, unknown>;
  return { ...payload, after };
}

export function toLiveEvent(event: StoredEvent): LiveEvent {
  return {
    id: event.id,
    type: event.type,
    entityType: event.entityType,
    entityId: event.entityId,
    payload: livePayload(event),
    occurredAt: event.occurredAt.toISOString(),
    actor: { kind: event.actorType, id: event.actorId },
  };
}

export function createRelay({ db, feed, revalidateMs = 60_000, onError }: RelayOptions): Relay {
  const report = onError ?? (() => {});

  /** Topics are kept per company: a task number means a different task in each one. */
  const keyOf = (companyId: string, topic: string) => `${companyId} ${topic}`;
  const subscribers = new Map<string, Set<LiveConnection>>();
  /** Every connection, with the keys it is subscribed to. */
  const connections = new Map<LiveConnection, Set<string>>();
  const byCredential = new Map<string, Set<LiveConnection>>();
  const credentialKey = (credential: LiveCredential) => `${credential.kind} ${credential.id}`;

  function remove(connection: LiveConnection): void {
    for (const key of connections.get(connection) ?? []) {
      const set = subscribers.get(key);
      set?.delete(connection);
      if (set?.size === 0) subscribers.delete(key);
    }
    connections.delete(connection);
    const sharing = byCredential.get(credentialKey(connection.credential));
    sharing?.delete(connection);
    if (sharing?.size === 0) byCredential.delete(credentialKey(connection.credential));
  }

  function drop(connection: LiveConnection): void {
    remove(connection);
    connection.close(CLOSE_UNAUTHENTICATED, 'unauthenticated');
  }

  async function relay(event: StoredEvent): Promise<void> {
    if (subscribers.size === 0) return;
    const message = toLiveEvent(event);
    const ofTask = taskOfCommentOrFile(event);
    if (ofTask !== null) message.payload = { taskId: ofTask };
    for (const { topic, whoMayHear } of await topicsOf(db, event)) {
      for (const delivery of deliveriesOf(db, event, message, whoMayHear)) {
        await sendToAllowed(event.companyId, topic, delivery.message, delivery.whoMayHear);
      }
    }
  }

  /**
   * Sends `message` on the topic to every subscriber whose actor `whoMayHear` lets hear it. The
   * audience is asked once for everyone listening, with one actor per person or token however
   * many sockets they have open.
   */
  async function sendToAllowed(
    companyId: string,
    topic: string,
    message: LiveEvent,
    whoMayHear: Audience,
  ): Promise<void> {
    const key = keyOf(companyId, topic);
    const listeners = [...(subscribers.get(key) ?? [])].filter(
      (connection) => connection.actor.companyId === companyId,
    );
    if (listeners.length === 0) return;
    // Each connection's actor as it is now: revalidation may replace it while the question is out.
    const actorAskedFor = new Map<LiveConnection, Actor>();
    const actorByIdentity = new Map<string, Actor>();
    for (const connection of listeners) {
      const { actor } = connection;
      const identity = `${actor.kind} ${actor.id} ${actor.role}`;
      if (!actorByIdentity.has(identity)) actorByIdentity.set(identity, actor);
      actorAskedFor.set(connection, actorByIdentity.get(identity)!);
    }
    let allowed: Set<Actor>;
    try {
      allowed = await whoMayHear([...actorByIdentity.values()]);
    } catch (error) {
      // The database did not answer: nobody is told, rather than someone who should not be.
      report(error);
      return;
    }
    for (const connection of listeners) {
      // Still subscribed: it may have left, or been dropped, while the question was out.
      if (allowed.has(actorAskedFor.get(connection)!) && subscribers.get(key)?.has(connection)) {
        connection.send({ op: 'event', topic, event: message });
      }
    }
  }

  /** Sends the event on the `company` topic, without its payload, to whoever may hear it. */
  async function relayOnCompanyTopic(event: StoredEvent): Promise<void> {
    if (!subscribers.has(keyOf(event.companyId, COMPANY_TOPIC))) return;
    const delivery = await companyDelivery(db, event);
    if (delivery === null) return;
    const message: LiveEvent = { ...toLiveEvent(event), payload: {}, subject: delivery.subject };
    await sendToAllowed(event.companyId, COMPANY_TOPIC, message, delivery.whoMayHear);
  }

  /**
   * Sends a new notification to every connection of its recipient, once the recipient is found to
   * still see it. Looks through all connections: there is one per open tab, a few hundred at most.
   */
  async function pushNotification(event: StoredEvent): Promise<void> {
    const { after } = event.payload as EventPayload<'notification.created'>;
    const recipientConnections = [...connections.keys()].filter(
      (connection) =>
        connection.actor.companyId === event.companyId &&
        connection.actor.kind === 'user' &&
        connection.actor.userId === after.userId,
    );
    const [first] = recipientConnections;
    if (!first) return;
    if (!(await canSee('notification', db, first.actor, event.entityId))) return;
    const rows = await db.select().from(notifications).where(eq(notifications.id, event.entityId));
    const [notification] = await notificationResponses(db, rows);
    if (!notification) return;
    for (const connection of recipientConnections) {
      // Still open: it may have closed while the questions were out.
      if (connections.has(connection)) connection.send({ op: 'notification', notification });
    }
  }

  /** Tells the people whose boards may have changed to read them again. */
  async function pushAccessChanged(event: StoredEvent): Promise<void> {
    const people = await peopleWhoseAccessChanged(db, event);
    const concerned = people === EVERYONE ? null : new Set(people.map((id) => id.toUpperCase()));
    for (const connection of [...connections.keys()]) {
      const { actor } = connection;
      if (actor.companyId !== event.companyId || actor.kind !== 'user') continue;
      if (actor.userId === null) continue;
      if (concerned !== null && !concerned.has(actor.userId.toUpperCase())) continue;
      connection.send({ op: 'access_changed' });
    }
  }

  /** Looks the connection's credential up again: keeps it with the actor now, or drops it. */
  async function revalidate(connection: LiveConnection): Promise<void> {
    try {
      const actor = await connection.revalidate();
      // Gone while the question was out.
      if (!connections.has(connection)) return;
      if (actor === null) drop(connection);
      else connection.actor = actor;
    } catch (error) {
      // The database did not answer: the connection stays, and so does the next try.
      report(error);
    }
  }

  /** Looks up again, at once, every connection of the person an event is about. */
  async function revalidatePerson(event: StoredEvent): Promise<void> {
    const personId = event.entityId.toUpperCase();
    for (const connection of [...connections.keys()]) {
      const { actor } = connection;
      if (actor.companyId !== event.companyId || actor.userId?.toUpperCase() !== personId) continue;
      await revalidate(connection);
    }
  }

  /** Events are relayed one after the other, so every socket gets them in feed order. */
  let queue: Promise<void> = Promise.resolve();
  const stopFeed = feed.subscribe((event) => {
    if (event.type === 'session.revoked' || event.type === 'api_token.revoked') {
      const kind = event.type === 'session.revoked' ? 'session' : 'api_token';
      for (const connection of [...(byCredential.get(`${kind} ${event.entityId}`) ?? [])]) {
        drop(connection);
      }
      return;
    }
    if (IDENTITY_EVENTS.has(event.type)) {
      queue = queue.then(() => revalidatePerson(event)).catch(report);
    }
    queue = queue.then(() => relayOnCompanyTopic(event)).catch(report);
    if (event.type === 'notification.created') {
      queue = queue.then(() => pushNotification(event)).catch(report);
      return;
    }
    if (PERMISSION_EVENTS.has(event.type)) {
      for (const connection of connections.keys()) {
        if (connection.actor.companyId === event.companyId) {
          connection.send({ op: 'permissions_changed' });
        }
      }
      return;
    }
    if (ACCESS_EVENTS.has(event.type)) {
      queue = queue.then(() => pushAccessChanged(event)).catch(report);
    }
    // Anything that is not about a board, a task, or a task's comments, files and time stays inside.
    const isRelayed =
      event.type.startsWith('board.') ||
      event.type.startsWith('task.') ||
      taskOfCommentOrFile(event) !== null ||
      taskOfTimeEntry(event) !== null;
    if (!isRelayed) return;
    queue = queue.then(() => relay(event)).catch(report);
  });

  let revalidating: Promise<void> | null = null;
  async function revalidateAll(): Promise<void> {
    for (const connection of [...connections.keys()]) {
      if (!connections.has(connection)) continue;
      await revalidate(connection);
    }
  }
  const timer = setInterval(() => {
    revalidating ??= revalidateAll().finally(() => {
      revalidating = null;
    });
  }, revalidateMs);
  timer.unref();

  return {
    add(connection) {
      connections.set(connection, new Set());
      const key = credentialKey(connection.credential);
      const sharing = byCredential.get(key) ?? new Set();
      byCredential.set(key, sharing.add(connection));
    },
    remove,
    async subscribe(connection, topic) {
      const held = connections.get(connection);
      if (!held) return 'not_found';
      const key = keyOf(connection.actor.companyId, topic);
      if (!held.has(key) && held.size >= MAX_SUBSCRIPTIONS) return 'limit';
      if (!(await canSubscribe(db, connection.actor, topic))) return 'not_found';
      // Gone while the question was out.
      if (!connections.has(connection)) return 'not_found';
      held.add(key);
      const set = subscribers.get(key) ?? new Set();
      subscribers.set(key, set.add(connection));
      return 'subscribed';
    },
    unsubscribe(connection, topic) {
      const key = keyOf(connection.actor.companyId, topic);
      connections.get(connection)?.delete(key);
      const set = subscribers.get(key);
      set?.delete(connection);
      if (set?.size === 0) subscribers.delete(key);
    },
    async close() {
      clearInterval(timer);
      stopFeed();
      await queue;
      await revalidating;
      subscribers.clear();
      connections.clear();
      byCredential.clear();
    },
  };
}
