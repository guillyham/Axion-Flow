// Chained follow-ups (spec §22): creating the next task of a chain, on request.
//
// Delivering a task never creates its follow-up: the move answers which one is next and the
// person confirms ("Criar"), or leaves it pending ("Agora não") for anyone to create later.
//
// Locks, in this order: the main task (shared, so it is not deleted halfway) → the chain item →
// board (shared) → Backlog stage → company number counter; see the order at the top of bus.ts.
// Holding the item row means two people creating the same follow-up at once go one after the
// other; the second sees it created (409).
import {
  activePeopleWhoSeeBoard,
  assertCanSee,
  boards,
  boardStages,
  taskFollowups,
  tasks,
  taskTypes,
  type Tx,
} from '@rr/db';
import { AppError, idInput, newId, positionBetween, type Actor } from '@rr/shared';
import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import { assertBoardOpen, lockStateOf } from './board-lock.js';
import { defineCommand } from './bus.js';
import { followupTitle } from './chain.js';
import { materializeDescriptionImages, withoutUnopenableImages } from './description-images.js';
import { organizedEntryGap } from './organized-entry.js';
import { assertCan } from './permissions.js';
import { copyTagsToNewTask } from './tags.js';
import {
  assertSeesBoardOfTask,
  assign,
  gapInStage,
  takeNumber,
  taskCreatedAfter,
  type TaskRow,
} from './tasks.js';

/**
 * Creates the task of one chain item. Input: `{ id }` (the item). The task is titled
 * `[TAG] <main number> - <main title>` (`followupTitle`), carries the item's type, the main task's project
 * (none when the main task has none) and the main task's description as it stands now, with its
 * inline images as the new task's own files (bug 2026-12-14: it used to come out empty), and the
 * main task's tags as they stand now, all but archived ones (bug 2026-12-14: none came). It goes
 * to the end of the first column of the main task's board (its Backlog, or its first open column once the Backlog
 * was removed, as for any new task), with `main_task_id` set. It is assigned to the person
 * Planejamento picked for the step, if any and if they may still be assigned on that board;
 * otherwise to nobody. A deleted main task took
 * its chain with it (spec §28), so its items are gone (`not_found`).
 * For whoever sees the chain (see `visibility.ts`) and may create tasks (`tasks.create`).
 * Guard point `task.create`, like any new task: the guards get the whole new task (a `TaskRow`).
 *
 * Item not visible → `not_found`; already created → `already_created` (409); the item before it
 * still to be created → `conflict` (the chain is sequential within each round). Emits `task.created` (with
 * `after.mainTaskId`) and then `followup.created` on the new task, then `task.tags_set` when the
 * main task has tags to carry over.
 */
export const createFollowup = defineCommand({
  name: 'followups.create',
  input: z.strictObject({ id: idInput }),
  guardPoint: 'task.create',
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    await assertCanSee('followup', tx, actor, input.id);
    await assertCan(tx, actor, 'tasks.create');

    const itemOfCompany = and(
      eq(taskFollowups.id, input.id),
      eq(taskFollowups.companyId, actor.companyId),
    );
    const [seen] = await tx
      .select({ mainTaskId: taskFollowups.taskId })
      .from(taskFollowups)
      .where(itemOfCompany);
    if (!seen) throw new AppError('not_found', 404);
    const [main] = await tx
      .select({
        id: tasks.id,
        boardId: tasks.boardId,
        projectId: tasks.projectId,
        number: tasks.number,
        title: tasks.title,
        description: tasks.description,
      })
      .from(tasks)
      .where(eq(tasks.id, seen.mainTaskId))
      .for('share');
    const [item] = await tx.select().from(taskFollowups).where(itemOfCompany).for('update');
    // Deleted with its main task meanwhile.
    if (!main || !item) throw new AppError('not_found', 404);
    // A follower of the main task sees its chain, but may not add tasks to a board it cannot see.
    await assertSeesBoardOfTask(tx, actor, main.id);
    if (item.createdTaskId !== null) throw new AppError('already_created', 409);
    const [before] = await tx
      .select({ createdTaskId: taskFollowups.createdTaskId })
      .from(taskFollowups)
      .where(
        and(
          eq(taskFollowups.taskId, item.taskId),
          eq(taskFollowups.round, item.round),
          lt(taskFollowups.position, item.position),
        ),
      )
      .orderBy(desc(taskFollowups.position))
      .limit(1);
    if (before && before.createdTaskId === null) {
      throw new AppError(
        'conflict',
        409,
        undefined,
        'The follow-up before this one is still to be created',
      );
    }

    const [type] = await tx
      .select({
        id: taskTypes.id,
        name: taskTypes.name,
        shortName: taskTypes.shortName,
        workKind: taskTypes.workKind,
      })
      .from(taskTypes)
      .where(eq(taskTypes.id, item.typeId));
    if (!type) throw new Error(`Chain item ${item.id} lost its type`);

    const [board] = await tx
      .select({ id: boards.id })
      .from(boards)
      .where(eq(boards.id, main.boardId))
      .for('share');
    const [firstStage] = await tx
      .select({ id: boardStages.id })
      .from(boardStages)
      .where(eq(boardStages.boardId, main.boardId))
      .orderBy(asc(boardStages.position))
      .limit(1)
      .for('update');
    if (!board || !firstStage) throw new Error(`The board of chain item ${item.id} has no stage`);
    // A follow-up is a new task on the main task's board: a locked board takes none.
    assertBoardOpen(await lockStateOf(tx, board.id));
    const entering = { id: null, typeId: type.id, isUrgent: false };
    const { lower, upper } =
      (await organizedEntryGap(tx, firstStage.id, entering)) ??
      (await gapInStage(tx, actor, firstStage.id, null, {}));
    const number = await takeNumber(tx, actor.companyId, undefined, ctx.now);
    // The work to do is written on the main task. An image whose file was deleted since is left out
    // rather than stopping the step, as for a board rule's task (board-automation-apply.ts).
    const description = await withoutUnopenableImages(tx, actor, main.description);

    const task: TaskRow = {
      id: newId(),
      companyId: actor.companyId,
      number,
      title: item.plannedTitle ?? followupTitle(type, main),
      boardId: board.id,
      stageId: firstStage.id,
      // A follow-up is part of its main task's work, in its project; a main task saved without one
      // (older data, the import) still gets its follow-up, without one (docs/features.md).
      projectId: main.projectId,
      typeId: type.id,
      position: positionBetween(lower, upper),
      enteredStageAt: ctx.now,
      desiredStartAt: null,
      desiredDueAt: null,
      runrunitStartedAt: null,
      runrunitClosedAt: null,
      isUrgent: false,
      isClosed: false,
      createdBy: actor.kind === 'user' ? actor.userId : null,
      description,
      createdFromTaskId: null,
      createdFromTaskNumber: null,
      mainTaskId: main.id,
      // The chain step's "most it should take" is the follow-up's estimate; a Contínua step's task
      // is Contínua, with none.
      estimateMinutes: item.isOngoing ? null : item.maxDurationMinutes,
      isOngoing: item.isOngoing,
      // A follow-up's chain is its main task's, switched there (chain-switch.ts).
      isChainEnabled: true,
      followsBoardChainRule: true,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await io.guard(task);

    await tx.insert(tasks).values(task);
    // Each inline image becomes the step's own attachment row (same file), as in tasks.create, so
    // deleting it on the main task leaves the step's picture in place.
    const imageEvents: Parameters<typeof io.emit>[0][] = [];
    const linkedDescription = await materializeDescriptionImages(
      tx,
      ctx,
      task.id,
      task.description,
      (event) => imageEvents.push(event),
    );
    if (linkedDescription !== task.description) {
      task.description = linkedDescription;
      await tx.update(tasks).set({ description: linkedDescription }).where(eq(tasks.id, task.id));
    }
    await tx
      .update(taskFollowups)
      .set({ createdTaskId: task.id })
      .where(eq(taskFollowups.id, item.id));
    io.emit({
      type: 'task.created',
      entityType: 'task',
      entityId: task.id,
      payload: { after: taskCreatedAfter(task) },
    });
    io.emit({
      type: 'followup.created',
      entityType: 'task',
      entityId: task.id,
      payload: {
        followupId: item.id,
        mainTaskId: main.id,
        position: item.position,
        round: item.round,
        typeId: type.id,
      },
    });
    await copyTagsToNewTask(tx, io.emit, main.id, task.id, ctx.now);
    const assigneeIds = await stillAssignable(tx, actor, board.id, item.plannedAssigneeId);
    await assign(tx, io.emit, task.id, assigneeIds, 0, ctx.now);
    // Creating never fails over a planned person; the new task's Registro says who was left out.
    if (item.plannedAssigneeId !== null && assigneeIds.length === 0) {
      io.emit({
        type: 'task.planned_assignee_skipped',
        entityType: 'task',
        entityId: task.id,
        payload: { taskTypeId: item.typeId, userId: item.plannedAssigneeId },
      });
    }
    imageEvents.forEach(io.emit);
    return task;
  },
});

/**
 * The step's planned person, when they may still be assigned on the board (the assignee pickers'
 * list); a person who left the board or the company since is left out, so creating never fails
 * (the caller tells the new task's Registro). Atribuir tarefas is not asked: whoever planned the
 * step chose the person and was asked then, as with a board rule's task (createTaskByRule).
 */
async function stillAssignable(
  tx: Tx,
  actor: Actor,
  boardId: string,
  plannedAssigneeId: string | null,
): Promise<string[]> {
  if (plannedAssigneeId === null) return [];
  const seeing = await activePeopleWhoSeeBoard(tx, actor.companyId, boardId);
  const isOffered = seeing.some((id) => id.toUpperCase() === plannedAssigneeId.toUpperCase());
  return isOffered ? [plannedAssigneeId] : [];
}
