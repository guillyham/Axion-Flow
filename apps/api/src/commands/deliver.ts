// "Entregar tarefa" (spec §27): a move into the board's delivery stage, without the client having
// to know which stage that is.
//
// It is `tasks.move` to the board's first `done` stage that is not aborted (an aborted stage is
// for dropped work, spec §22), so the same guards (`task.move`), events
// and delivery prompt apply: the result's `nextFollowup` is offered to the person, and nothing is
// created here (spec §22).
import { boardStages } from '@rr/db';
import { AppError } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { assertCanWriteTask, moveTask, numberInput, visibleTaskByNumber } from './tasks.js';

/**
 * Delivers a task: moves it to the end of the first `done` stage of its board that is not aborted. Input:
 * `{ number, overrideColumnRules? }`. Returns what `tasks.move` returns, `nextFollowup` included.
 * A task the actor cannot see → `not_found`; a task already in a `done` stage →
 * `already_delivered`; a board with no `done` stage → `no_done_stage`; a board rule that refuses
 * the move → `blocked`; a column rule it does not meet → `column_requirements_unmet` (see
 * `tasks.move`, which also takes `overrideColumnRules`).
 */
export const deliverTask = defineCommand({
  name: 'tasks.deliver',
  input: z.strictObject({ number: numberInput, overrideColumnRules: z.boolean().optional() }),
  guardPoint: 'task.move',
  async run(tx, ctx, input, io) {
    const task = await visibleTaskByNumber(tx, ctx.actor, input.number);
    await assertCanWriteTask(tx, ctx.actor, task);

    const stages = await tx
      .select({
        id: boardStages.id,
        timeBehaviour: boardStages.timeBehaviour,
        isAborted: boardStages.isAborted,
      })
      .from(boardStages)
      .where(eq(boardStages.boardId, task.boardId))
      .orderBy(asc(boardStages.position));
    const current = stages.find((stage) => stage.id === task.stageId);
    if (current?.timeBehaviour === 'done') throw new AppError('already_delivered', 409);
    const doneStage = stages.find((stage) => stage.timeBehaviour === 'done' && !stage.isAborted);
    if (!doneStage) throw new AppError('no_done_stage', 422);

    // `tasks.move` locks the stage and then the task, and checks again that nothing changed.
    const { overrideColumnRules } = input;
    return moveTask.run(
      tx,
      ctx,
      { number: task.number, stageId: doneStage.id, overrideColumnRules },
      io,
    );
  },
});
