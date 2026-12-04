// Organizar coluna: puts a column's tasks in the order a person chose, such as
// "Urgente > Revisar o código > Implementação Web > Teste".
//
// Each task that changes place goes through `tasks.move` inside this one transaction, the way
// Play moves tasks (play.ts): the same permissions, guard rules and `task.moved` event as a drag.
// A task that is already where it belongs is not moved, so it gets no event.
import { boardStages, canSee, tasks, visibleTasks, type Tx } from '@rr/db';
import { AppError, organizeStageBody, URGENT_ORGANIZE_ENTRY } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import { assertCanMoveOn, moveTask } from './tasks.js';

type ColumnTask = { number: number; typeId: string | null; isUrgent: boolean };

/**
 * Where a task goes in the order: the first entry it matches (being urgent, or its type), and
 * after every entry when it matches none.
 */
function rankOf(task: ColumnTask, order: string[]): number {
  const matches = (entry: string) =>
    entry === URGENT_ORGANIZE_ENTRY ? task.isUrgent : entry === task.typeId;
  const index = order.findIndex(matches);
  return index === -1 ? order.length : index;
}

/** The column in its new order. The sort is stable: within a group the order stays as it was. */
export function organizedOrder(column: ColumnTask[], order: string[]): ColumnTask[] {
  return [...column].sort((a, b) => rankOf(a, order) - rankOf(b, order));
}

/** The column's tasks the actor sees, top to bottom. */
async function columnTasks(tx: Tx, ctx: CommandContext, stageId: string): Promise<ColumnTask[]> {
  return tx
    .select({ number: tasks.number, typeId: tasks.typeId, isUrgent: tasks.isUrgent })
    .from(tasks)
    .where(and(eq(tasks.stageId, stageId), visibleTasks(tx, ctx.actor)))
    .orderBy(asc(tasks.position), asc(tasks.id));
}

/**
 * Moves each task right after the one that now comes before it, top to bottom, and only when it
 * is not there already. Returns how many tasks moved.
 */
async function placeInOrder(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  stageId: string,
  current: ColumnTask[],
  wanted: ColumnTask[],
): Promise<number> {
  const column = current.map((task) => task.number);
  let moved = 0;
  for (const [index, task] of wanted.entries()) {
    const previous = index === 0 ? null : wanted[index - 1]!.number;
    const at = column.indexOf(task.number);
    const previousNow = at === 0 ? null : column[at - 1]!;
    if (previousNow === previous) continue;

    const place = previous === null ? { before: column[0]! } : { after: previous };
    await moveTask.run(tx, ctx, { number: task.number, stageId, ...place }, io);
    column.splice(at, 1);
    column.splice(previous === null ? 0 : column.indexOf(previous) + 1, 0, task.number);
    moved += 1;
  }
  return moved;
}

/**
 * Organizes a column. Input: `{ stageId, order }`, `order` being `urgent` and task type ids, first
 * to last. Needs to be able to move tasks on the board (as a drag would); a stage the actor does
 * not see → `not_found`. Returns `{ moved }`, the number of tasks that changed place.
 */
export const organizeStage = defineCommand({
  name: 'stages.organize',
  input: organizeStageBody.extend({ stageId: z.string().min(1) }),
  // Each move is guarded by `tasks.move`; a column already in order moves nothing.
  guardPoint: 'task.move',
  guardsOnlySometimes: true,
  async run(tx, ctx, input, io) {
    if (!(await canSee('stage', tx, ctx.actor, input.stageId))) {
      throw new AppError('not_found', 404);
    }
    const [stage] = await tx
      .select({ boardId: boardStages.boardId })
      .from(boardStages)
      .where(eq(boardStages.id, input.stageId));
    if (!stage) throw new AppError('not_found', 404);
    await assertCanMoveOn(tx, ctx.actor, stage.boardId);

    const current = await columnTasks(tx, ctx, input.stageId);
    const wanted = organizedOrder(current, input.order);
    const moved = await placeInOrder(tx, ctx, io, input.stageId, current, wanted);
    return { moved };
  },
});
