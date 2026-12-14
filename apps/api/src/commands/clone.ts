// Clonar (spec §26): a new task, with a new number, made from another one.
//
// The person picks the title, the board and stage, and which parts come along: assignees, files,
// description, tags (bug 2026-12-14: there was no way to bring them), follow-ups (unless the target board's chain rule for the type sets the chain, as
// for any new task). The type and the project always do. Comments and the task log never
// do (nor dates and urgency, which belong to the original's own schedule). Assignees, and the
// people the follow-ups are planned for, come only as far as Atribuir tarefas reaches. The clone
// is linked to its original only by its `task.cloned` event (the log's "clonada de #N");
// `created_from_task_id` stays for "Criar a partir desta".
//
// Locks, in the order of `tasks.create`: target board (shared) → target stage → the original task
// (shared, so it is not deleted while being copied) → the company's number counter.
import { attachments, taskAssignees, tasks, activePeopleWhoSeeBoard, users, type Tx } from '@rr/db';
import {
  AppError,
  cloneTaskBody,
  newId,
  positionBetween,
  TASK_NUMBER_MAX,
  TASK_TITLE_MAX,
  type Actor,
} from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type Emit } from './bus.js';
import { chainRuleFor } from './chain-rules.js';
import { chainStepsOf, insertChainItems, type ChainStep } from './chain.js';
import { organizedEntryGap } from './organized-entry.js';
import { copyTagsToNewTask } from './tags.js';
import { assertCan, assignableAmong } from './permissions.js';
import { materializeDescriptionImages } from './description-images.js';
import {
  assign,
  gapInStage,
  lockTargetStage,
  takeNumber,
  taskCreatedAfter,
  assertSeesBoardOfTask,
  visibleTaskByNumber,
  type TaskRow,
} from './tasks.js';

/** `(cópia) <title>`, cut to the longest title there may be (never inside a character). */
export function defaultCloneTitle(title: string): string {
  const characters = Array.from(`(cópia) ${title}`);
  while (characters.join('').length > TASK_TITLE_MAX) characters.pop();
  return characters.join('');
}

/**
 * The original's assignees, in order, who may be assigned on the clone's board: active people
 * who see it, and whom the actor may assign (Atribuir tarefas). The others are left out rather
 * than refusing the clone: the person asked to copy the assignees, not to choose them, and the
 * dialog has no way to pick some.
 */
async function assignableAssignees(
  tx: Tx,
  actor: Actor,
  originalId: string,
  boardId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ userId: taskAssignees.userId, isActive: users.isActive })
    .from(taskAssignees)
    .innerJoin(users, eq(users.id, taskAssignees.userId))
    .where(eq(taskAssignees.taskId, originalId))
    .orderBy(asc(taskAssignees.position));
  const seeing = new Set(await activePeopleWhoSeeBoard(tx, actor.companyId, boardId));
  const offered = rows.map((row) => row.userId).filter((userId) => seeing.has(userId));
  const assignable = await assignableAmong(tx, actor, offered);
  return offered.filter((userId) => assignable.has(userId));
}

/**
 * The original's chain as the clone gets it: a step keeps its planned person only when the actor
 * may assign them (Atribuir tarefas). Creating the step's task later asks nobody
 * (`stillAssignable` in followups.ts), so a copy never plants a person the actor may not choose.
 */
async function copiedChainSteps(tx: Tx, actor: Actor, originalId: string): Promise<ChainStep[]> {
  const steps = await chainStepsOf(tx, originalId);
  const plannedIds = steps.flatMap((step) => step.plannedAssigneeId ?? []);
  const assignable = await assignableAmong(tx, actor, [...new Set(plannedIds)]);
  return steps.map((step) => {
    const keepsPerson = step.plannedAssigneeId != null && assignable.has(step.plannedAssigneeId);
    return keepsPerson ? step : { ...step, plannedAssigneeId: null };
  });
}

/**
 * Copies every file the original shows in its Anexos list (its own and those on its comments)
 * onto the clone itself: comments are not copied, so the files are on no comment. New rows with
 * the same `file_key` (the bytes are shared, as with a comment's copy), keeping who uploaded each.
 * Emits `attachment.created` for each copy, oldest first.
 *
 * The originals are locked for share: a delete of one of them waits until the copy is committed,
 * so the worker, which removes a file once no row uses its key, sees the copy and keeps the bytes.
 */
async function copyAttachments(tx: Tx, emit: Emit, original: TaskRow, clone: TaskRow) {
  const rows = await tx
    .select()
    .from(attachments)
    .where(eq(attachments.taskId, original.id))
    .orderBy(asc(attachments.id))
    .for('share');
  const copies = rows.map((attachment) => ({
    ...attachment,
    id: newId(),
    taskId: clone.id,
    commentId: null,
    createdAt: clone.createdAt,
  }));
  if (copies.length === 0) return;
  await tx.insert(attachments).values(copies);
  for (const copy of copies) {
    emit({
      type: 'attachment.created',
      entityType: 'attachment',
      entityId: copy.id,
      payload: {
        after: {
          taskId: copy.taskId,
          commentId: copy.commentId,
          fileKey: copy.fileKey,
          fileName: copy.fileName,
          contentType: copy.contentType,
          sizeBytes: copy.sizeBytes,
          uploadedBy: copy.uploadedBy,
        },
      },
    });
  }
}

/**
 * Clones a task. Input: `{ number, title?, boardId, stageId, copy }` (see `cloneTaskBody`). The
 * clone goes to the end of `stageId`. For whoever sees the original and the target board and may
 * create tasks (`tasks.create`, else `forbidden`). Guard point `task.create`, like any new task: the guards get
 * the whole new task (a `TaskRow`).
 *
 * The clone's chain is what the target board's chain rule for its type gives, as for any new task
 * (spec §22); without a rule, or when `copy.followups` is asked for without `applyChainRule: true`,
 * it is the original's, if asked for. `task.created` says in `appliedChainRule` which it was.
 *
 * Original, board or stage not visible → `not_found`; a stage of another board → `validation`.
 * Emits `task.created` (with the copied chain in `after.followups` when there is one), then
 * `task.cloned` `{ fromNumber }`, one `task.assigned` per copied assignee, `task.tags_set` for the
 * copied tags, and one `attachment.created` per copied file.
 */
export const cloneTask = defineCommand({
  name: 'tasks.clone',
  input: cloneTaskBody.extend({ number: z.number().int().positive().max(TASK_NUMBER_MAX) }),
  guardPoint: 'task.create',
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const found = await visibleTaskByNumber(tx, actor, input.number);
    await assertSeesBoardOfTask(tx, actor, found.id);
    await assertCan(tx, actor, 'tasks.create');
    const { board, stage } = await lockTargetStage(tx, actor, input.boardId, input.stageId);

    const [original] = await tx.select().from(tasks).where(eq(tasks.id, found.id)).for('share');
    // Deleted between the visibility check and the lock: gone all the same.
    if (!original) throw new AppError('not_found', 404);

    const assigneeIds = input.copy.assignees
      ? await assignableAssignees(tx, actor, original.id, board.id)
      : [];
    const boardRule = await chainRuleFor(tx, board.id, original.typeId);
    const wantsRule = input.applyChainRule ?? !input.copy.followups;
    const ruleChain = wantsRule ? boardRule : null;
    const refusedRule = !wantsRule && boardRule !== null;
    const copiedChain = input.copy.followups ? await copiedChainSteps(tx, actor, original.id) : [];
    const entering = { id: null, typeId: original.typeId, isUrgent: false };
    const { lower, upper } =
      (await organizedEntryGap(tx, stage.id, entering)) ??
      (await gapInStage(tx, actor, stage.id, null, {}));
    const number = await takeNumber(tx, actor.companyId, undefined, ctx.now);

    const clone: TaskRow = {
      id: newId(),
      companyId: actor.companyId,
      number,
      title: input.title ?? defaultCloneTitle(original.title),
      boardId: board.id,
      stageId: stage.id,
      projectId: original.projectId,
      typeId: original.typeId,
      position: positionBetween(lower, upper),
      enteredStageAt: ctx.now,
      desiredStartAt: null,
      desiredDueAt: null,
      runrunitStartedAt: null,
      runrunitClosedAt: null,
      isUrgent: false,
      isClosed: false,
      createdBy: actor.kind === 'user' ? actor.userId : null,
      description: input.copy.description ? original.description : null,
      createdFromTaskId: null,
      createdFromTaskNumber: null,
      mainTaskId: null,
      // Like the dates, the estimate is the original's own plan and is not copied (spec §26).
      estimateMinutes: null,
      isOngoing: false,
      // Tarefas encadeadas start on (chain-switch.ts); the switch is not copied.
      isChainEnabled: true,
      followsBoardChainRule: ruleChain !== null || (!refusedRule && copiedChain.length === 0),
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await io.guard(clone);

    await tx.insert(tasks).values(clone);
    const imageEvents: Parameters<Emit>[0][] = [];
    if (input.copy.attachments)
      await copyAttachments(tx, (event) => imageEvents.push(event), original, clone);
    const linkedDescription = await materializeDescriptionImages(
      tx,
      ctx,
      clone.id,
      clone.description,
      (event) => imageEvents.push(event),
    );
    if (linkedDescription !== clone.description) {
      clone.description = linkedDescription;
      await tx.update(tasks).set({ description: linkedDescription }).where(eq(tasks.id, clone.id));
    }
    const followups = await insertChainItems(tx, clone, ruleChain ?? copiedChain, ctx.now);
    io.emit({
      type: 'task.created',
      entityType: 'task',
      entityId: clone.id,
      payload: { appliedChainRule: ruleChain !== null, after: taskCreatedAfter(clone, followups) },
    });
    io.emit({
      type: 'task.cloned',
      entityType: 'task',
      entityId: clone.id,
      payload: { fromNumber: original.number },
    });
    await assign(tx, io.emit, clone.id, assigneeIds, 0, ctx.now);
    if (input.copy.tags) await copyTagsToNewTask(tx, io.emit, original.id, clone.id, ctx.now);
    imageEvents.forEach(io.emit);
    return clone;
  },
});
