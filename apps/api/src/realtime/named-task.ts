// Some events name a second task besides their own: a pause by a switch (`time_entry.stopped` with
// `switchedToTaskId`) names the task played instead, and a clone (`task.cloned`) the task it was
// cloned from. That task may be on a board some of those who hear the event do not see, so the
// relay (relay.ts) sends the event whole only to who also sees that task (visibility.ts
// `actorsWhoSeeTask`), and without it to everyone else who may hear it, as the Registro does
// (routes/task-log.ts).
import { actorsWhoSeeTask, tasks, type Db } from '@rr/db';
import type { Actor, EventPayload, StoredEvent } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { Audience } from './audience.js';
import type { LiveEvent } from './relay.js';

/** One message for a topic, and who of its listeners may hear that message. */
export type LiveDelivery = { message: LiveEvent; whoMayHear: Audience };

/** The second task an event names, and the event's payload without it. */
type NamedTask = {
  /** The task's id; null when no task has that number any more (deleted: nothing to hide). */
  taskId: () => Promise<string | null>;
  payloadWithout: unknown;
};

/** The id of the company's task with that number, if one still has it. */
async function taskIdByNumber(db: Db, companyId: string, number: number): Promise<string | null> {
  const [task] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.number, number)));
  return task?.id ?? null;
}

/** The second task `message` names, or null when it names none. */
function namedTaskOf(db: Db, event: StoredEvent, message: LiveEvent): NamedTask | null {
  if (event.type === 'time_entry.stopped') {
    const payload = message.payload as EventPayload<'time_entry.stopped'>;
    const { switchedToTaskId, switchedToTaskNumber: _number, ...payloadWithout } = payload;
    if (switchedToTaskId === undefined || switchedToTaskId === null) return null;
    return { taskId: async () => switchedToTaskId, payloadWithout };
  }
  if (event.type === 'task.cloned') {
    const { fromNumber, ...payloadWithout } = message.payload as EventPayload<'task.cloned'>;
    return { taskId: () => taskIdByNumber(db, event.companyId, fromNumber), payloadWithout };
  }
  return null;
}

/**
 * Who sees the task, asked once per actor however many times it is asked: the two deliveries of
 * one topic ask about the same listeners. Everyone, when the task is gone.
 */
function seesTaskOnce(db: Db, taskId: () => Promise<string | null>): Audience {
  const answered = new Map<Actor, boolean>();
  return async (actors) => {
    const unasked = actors.filter((actor) => !answered.has(actor));
    if (unasked.length > 0) {
      const id = await taskId();
      const seeing = id === null ? new Set(unasked) : await actorsWhoSeeTask(db, unasked, id);
      for (const actor of unasked) answered.set(actor, seeing.has(actor));
    }
    return new Set(actors.filter((actor) => answered.get(actor)));
  };
}

/**
 * What the topic's listeners get of `event`: the message as it is, to whoever `whoMayHear` lets
 * hear it; for an event that names a second task, the whole message only to those who also see
 * that task, and the message without it to the others.
 */
export function deliveriesOf(
  db: Db,
  event: StoredEvent,
  message: LiveEvent,
  whoMayHear: Audience,
): LiveDelivery[] {
  const named = namedTaskOf(db, event, message);
  if (named === null) return [{ message, whoMayHear }];
  const seesNamedTask = seesTaskOnce(db, named.taskId);
  return [
    {
      message,
      whoMayHear: async (actors) => {
        const hearing = await whoMayHear(actors);
        const seeing = await seesNamedTask(actors);
        return new Set([...hearing].filter((actor) => seeing.has(actor)));
      },
    },
    {
      message: { ...message, payload: named.payloadWithout },
      whoMayHear: async (actors) => {
        const hearing = await whoMayHear(actors);
        const seeing = await seesNamedTask(actors);
        return new Set([...hearing].filter((actor) => !seeing.has(actor)));
      },
    },
  ];
}
