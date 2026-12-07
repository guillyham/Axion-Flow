// A pause by a switch (`time_entry.stopped` with `switchedToTaskId`) names the task the person
// played instead. That task may be on a board some of those who hear the pause do not see, so the
// relay (relay.ts) sends the pause whole only to who also sees that task (visibility.ts
// `actorsWhoSeeTask`), and without the task played instead to everyone else who may hear it.
import { actorsWhoSeeTask, type Db } from '@rr/db';
import type { Actor, EventPayload, StoredEvent } from '@rr/shared';
import type { Audience } from './audience.js';
import type { LiveEvent } from './relay.js';

/** One message for a topic, and who of its listeners may hear that message. */
export type LiveDelivery = { message: LiveEvent; whoMayHear: Audience };

/** The task a switch played instead, or null for any other event. */
function switchedTaskOf(event: StoredEvent): string | null {
  if (event.type !== 'time_entry.stopped') return null;
  const payload = event.payload as EventPayload<'time_entry.stopped'>;
  return payload.switchedToTaskId ?? null;
}

/**
 * Who sees the task, asked once per actor however many times it is asked: the two deliveries of
 * one topic ask about the same listeners.
 */
function seesTaskOnce(db: Db, taskId: string): Audience {
  const answered = new Map<Actor, boolean>();
  return async (actors) => {
    const unasked = actors.filter((actor) => !answered.has(actor));
    if (unasked.length > 0) {
      const seeing = await actorsWhoSeeTask(db, unasked, taskId);
      for (const actor of unasked) answered.set(actor, seeing.has(actor));
    }
    return new Set(actors.filter((actor) => answered.get(actor)));
  };
}

/**
 * What the topic's listeners get of `event`: the message as it is, to whoever `whoMayHear` lets
 * hear it; for a pause by a switch, the whole message only to those who also see the task played
 * instead, and the message without that task to the others.
 */
export function deliveriesOf(
  db: Db,
  event: StoredEvent,
  message: LiveEvent,
  whoMayHear: Audience,
): LiveDelivery[] {
  const switchedTo = switchedTaskOf(event);
  if (switchedTo === null) return [{ message, whoMayHear }];
  const seesSwitchedTo = seesTaskOnce(db, switchedTo);
  const {
    switchedToTaskId: _id,
    switchedToTaskNumber: _number,
    ...withoutSwitchedTo
  } = message.payload as EventPayload<'time_entry.stopped'>;
  return [
    {
      message,
      whoMayHear: async (actors) => {
        const hearing = await whoMayHear(actors);
        const seeing = await seesSwitchedTo(actors);
        return new Set([...hearing].filter((actor) => seeing.has(actor)));
      },
    },
    {
      message: { ...message, payload: withoutSwitchedTo },
      whoMayHear: async (actors) => {
        const hearing = await whoMayHear(actors);
        const seeing = await seesSwitchedTo(actors);
        return new Set([...hearing].filter((actor) => !seeing.has(actor)));
      },
    },
  ];
}
