// Organizar coluna: puts a column's tasks in the order a person chose, such as
// "Urgente > Revisar o código > Implementação Web > Teste", saves that order for the board
// (organize-order.ts) and turns the column's "Automático" on or off (owner request 2026-12-09:
// with it on, entering tasks go to their place by themselves, organized-entry.ts).
//
// Each task that changes place goes through `tasks.move` inside this one transaction, the way
// Play moves tasks (play.ts): the same permissions, guard rules and `task.moved` event as a drag.
// A task that is already where it belongs is not moved, so it gets no event.
import { boards, boardStages, canSee, tasks, visibleTasks, type Tx } from '@rr/db';
import { AppError, organizeStageBody } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import { rankInOrder } from './organized-entry.js';
import { saveOrganizeOrder } from './organize-order.js';
import { assertCan } from './permissions.js';
import { moveTask } from './tasks.js';

type ColumnTask = { number: number; typeId: string | null; isUrgent: boolean };

/** The column in its new order. The sort is stable: within a group the order stays as it was. */
export function organizedOrder(column: ColumnTask[], order: string[]): ColumnTask[] {
  return [...column].sort((a, b) => rankInOrder(a, order) - rankInOrder(b, order));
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
 * Turns the column's "Automático" on or off, with its `board.stage_updated`, when that changes.
 */
async function setAutomatic(
  tx: Tx,
  io: CommandIO,
  stage: { id: string; boardId: string; isOrganizedAutomatically: boolean },
  isOrganizedAutomatically: boolean,
  now: Date,
): Promise<void> {
  if (stage.isOrganizedAutomatically === isOrganizedAutomatically) return;
  await tx
    .update(boardStages)
    .set({ isOrganizedAutomatically, updatedAt: now })
    .where(eq(boardStages.id, stage.id));
  io.emit({
    type: 'board.stage_updated',
    entityType: 'board',
    entityId: stage.boardId,
    payload: {
      stageId: stage.id,
      before: { isOrganizedAutomatically: stage.isOrganizedAutomatically },
      after: { isOrganizedAutomatically },
    },
  });
}

/**
 * Organizes a column. Input: `{ stageId, order, isOrganizedAutomatically? }`, `order` being
 * `urgent` and task type ids, first to last. Saves `order` as the board's order
 * (`board.organize_order_set` when it changed) and, when `isOrganizedAutomatically` is given, the
 * column's switch (`board.stage_updated` when it changed), then sorts the column. Needs
 * Editar tarefas at "todas": the order and the switch are the whole board's, for everybody's cards,
 * so nobody sets them who edits only some of its tasks. Each task is then moved with its own check,
 * as dragging it asks. A stage the actor does not see → `not_found`. Returns `{ moved }`, the number of tasks
 * that changed place.
 */
export const organizeStage = defineCommand({
  name: 'stages.organize',
  input: organizeStageBody.extend({ stageId: z.string().min(1) }),
  // Each move is guarded by `tasks.move`; a column already in order moves nothing.
  guardPoint: 'task.move',
  guardsOnlySometimes: true,
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (!(await canSee('stage', tx, actor, input.stageId))) {
      throw new AppError('not_found', 404);
    }
    const [stage] = await tx
      .select({
        id: boardStages.id,
        boardId: boardStages.boardId,
        companyId: boardStages.companyId,
        isOrganizedAutomatically: boardStages.isOrganizedAutomatically,
      })
      .from(boardStages)
      .where(eq(boardStages.id, input.stageId));
    if (!stage) throw new AppError('not_found', 404);
    // No task named: only Editar tarefas at "todas" answers yes.
    await assertCan(tx, actor, 'tasks.edit');
    // The order names who saved it: only a person organizes a column.
    if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
    // Two people organizing the board at once take turns, so the board's order is one of theirs,
    // whole. The board comes first in the lock order (bus.ts), then its stage, then its tasks.
    await tx
      .select({ id: boards.id })
      .from(boards)
      .where(eq(boards.id, stage.boardId))
      .for('update');

    await saveOrganizeOrder(tx, io.emit, {
      boardId: stage.boardId,
      companyId: stage.companyId,
      order: input.order,
      setBy: actor.userId,
      now: ctx.now,
    });
    if (input.isOrganizedAutomatically !== undefined) {
      await setAutomatic(tx, io, stage, input.isOrganizedAutomatically, ctx.now);
    }

    const current = await columnTasks(tx, ctx, input.stageId);
    const wanted = organizedOrder(current, input.order);
    const moved = await placeInOrder(tx, ctx, io, input.stageId, current, wanted);
    return { moved };
  },
});
