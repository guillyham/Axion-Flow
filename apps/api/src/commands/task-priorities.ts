// Each person's own order of their tasks (Eu › Tarefas para mim › Por prioridade), the copy of
// Runrun.it's per-person priority list. A save replaces the whole order. Only the person sets
// their own (there is no person in the input: it is always the actor). Tasks the person cannot see
// (visibility.ts), of another company or that do not exist are dropped, never stored. Delivered or
// unassigned tasks keep their place: the list only ranks what it shows. Saving the order already
// stored changes nothing and writes no event.
import { personalTaskPriorities, tasks, users, visibleTaskIds, type Tx } from '@rr/db';
import {
  MAX_TASK_PRIORITIES,
  myTaskPrioritiesBody,
  normalisePreferences,
  type Actor,
  type MyTaskPrioritiesResponse,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { lockActingPerson } from './acting-person.js';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';

type PlacedTask = { id: string; number: number };

/** The tasks behind `taskNumbers` that the actor sees, in the order given. */
async function visibleTasksInOrder(
  tx: Tx,
  actor: Actor,
  taskNumbers: readonly number[],
): Promise<PlacedTask[]> {
  if (taskNumbers.length === 0) return [];
  const rows = await tx
    .select({ id: tasks.id, number: tasks.number })
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        inArray(tasks.number, [...taskNumbers]),
        inArray(tasks.id, visibleTaskIds(tx, actor)),
      ),
    );
  const byNumber = new Map(rows.map((row) => [row.number, row]));
  const placed: PlacedTask[] = [];
  for (const number of taskNumbers) {
    const task = byNumber.get(number);
    if (task) placed.push(task);
  }
  return placed;
}

/** The task ids of the person's stored order, most important first. */
async function storedOrder(tx: Tx, userId: string): Promise<string[]> {
  const rows = await tx
    .select({ taskId: personalTaskPriorities.taskId })
    .from(personalTaskPriorities)
    .where(eq(personalTaskPriorities.userId, userId))
    .orderBy(asc(personalTaskPriorities.position));
  return rows.map((row) => row.taskId);
}

function sameOrder(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

/**
 * Replaces the actor's order with `taskNumbers` (the ones they see, in that order) and writes
 * `user.task_priorities_set`; the same order again changes nothing and writes no event. A drag
 * saves through it, and so does play when it puts the task first (`putFirstInMyPriorities`).
 */
async function saveMyTaskPriorities(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  taskNumbers: readonly number[],
): Promise<MyTaskPrioritiesResponse> {
  const userId = await lockActingPerson(tx, ctx.actor);
  const placed = await visibleTasksInOrder(tx, ctx.actor, taskNumbers);
  const before = await storedOrder(tx, userId);
  const after = placed.map((task) => task.id);
  const result = { taskNumbers: placed.map((task) => task.number) };
  if (sameOrder(before, after)) return result;

  await tx.delete(personalTaskPriorities).where(eq(personalTaskPriorities.userId, userId));
  if (placed.length > 0) {
    await tx.insert(personalTaskPriorities).values(
      placed.map((task, index) => ({
        userId,
        taskId: task.id,
        position: index + 1,
        savedAt: ctx.now,
      })),
    );
  }
  io.emit({
    type: 'user.task_priorities_set',
    entityType: 'user',
    entityId: userId,
    payload: { before: { taskIds: before }, after: { taskIds: after } },
  });
  return result;
}

export const setMyTaskPriorities = defineCommand({
  name: 'users.set_task_priorities',
  input: myTaskPrioritiesBody,
  run: (tx, ctx, { taskNumbers }, io) => saveMyTaskPriorities(tx, ctx, io, taskNumbers),
});

/**
 * Play with "Fica em primeiro" (`priorityOnPlay`, owner 2026-12-10): the played task goes to the
 * top of the actor's own order and the rest keep theirs, saved as a drag saves it, so it stays
 * first after pause. With "Volta ao lugar" nothing is saved. Only a person's own play: a service
 * token has no order of its own.
 */
export async function putFirstInMyPriorities(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  taskNumber: number,
): Promise<void> {
  const { actor } = ctx;
  if (actor.kind !== 'user' || actor.userId === null) return;
  const [person] = await tx
    .select({ preferences: users.preferences })
    .from(users)
    .where(eq(users.id, actor.userId));
  if (normalisePreferences(person?.preferences).priorityOnPlay !== 'staysFirst') return;
  const stored = await tx
    .select({ number: tasks.number })
    .from(personalTaskPriorities)
    .innerJoin(tasks, eq(tasks.id, personalTaskPriorities.taskId))
    .where(eq(personalTaskPriorities.userId, actor.userId))
    .orderBy(asc(personalTaskPriorities.position));
  const others = stored.map((row) => row.number).filter((number) => number !== taskNumber);
  await saveMyTaskPriorities(tx, ctx, io, [taskNumber, ...others].slice(0, MAX_TASK_PRIORITIES));
}
