// Board automations "Criar em outro quadro" (docs/design/automations/cross-board-chain.md): adding,
// changing and removing a board's rules. The rule runs in the worker (`boardAutomations.apply`).
//
// Who may: whoever has `boards.manage_rules` at a reach that covers the board, the same switch as
// the chain and column rules (being the board's admin counts only through "os que administra").
// Saving makes the saver the person the rule acts as (cross-board-chain.md, "Who
// the rule acts as"), so the saver must be able to create tasks on the target board: for a fixed
// board that board, for "sprint atual" the board it points to today. It is checked again at every
// run, since a sprint changes and so do people's permissions.
//
// Locks: the board (lock order step 1), then the rule.
import { boardAutomations, boardStages, canSeeBoard, taskTypes, type Db, type Tx } from '@rr/db';
import {
  AppError,
  boardAutomationFields,
  checkBoardAutomationTarget,
  idInput,
  MAX_BOARD_AUTOMATIONS,
  newId,
  type Actor,
  type BoardAutomationBody,
} from '@rr/shared';
import { and, asc, count, eq } from 'drizzle-orm';
import { z } from 'zod';
import { lockStateOf } from './board-lock.js';
import { resolveTargetBoard } from './board-automation-target.js';
import { lockBoardFor } from './boards.js';
import { defineCommand, type CommandContext, type Emit } from './bus.js';
import { actorCan } from './permissions.js';

export type BoardAutomationRow = typeof boardAutomations.$inferSelect;

/** The rule's fields as its events carry them. */
function eventFields(rule: BoardAutomationRow) {
  return {
    name: rule.name,
    isEnabled: rule.isEnabled,
    triggerStageId: rule.triggerStageId,
    taskTypeId: rule.taskTypeId,
    targetMode: rule.targetMode,
    targetNameStem: rule.targetNameStem,
    targetBoardId: rule.targetBoardId,
    createdTypeId: rule.createdTypeId,
    missingEstimatePolicy: rule.missingEstimatePolicy,
    savedBy: rule.savedBy,
  };
}

/** The board's rules, oldest first. */
export async function readBoardAutomations(
  db: Db | Tx,
  boardId: string,
): Promise<BoardAutomationRow[]> {
  return db
    .select()
    .from(boardAutomations)
    .where(eq(boardAutomations.boardId, boardId))
    .orderBy(asc(boardAutomations.createdAt), asc(boardAutomations.id));
}

export async function readBoardAutomation(
  db: Db | Tx,
  companyId: string,
  automationId: string,
): Promise<BoardAutomationRow | null> {
  const [rule] = await db
    .select()
    .from(boardAutomations)
    .where(and(eq(boardAutomations.id, automationId), eq(boardAutomations.companyId, companyId)));
  return rule ?? null;
}

function invalid(path: string, message: string): AppError {
  return new AppError('validation', 400, { issues: [{ path, message }] });
}

/** The column, when it is one of the board's; else `validation` on `triggerStageId`. */
async function stageOfBoard(tx: Tx, boardId: string, stageId: string): Promise<string> {
  const [stage] = await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.id, stageId), eq(boardStages.boardId, boardId)));
  if (!stage) throw invalid('triggerStageId', 'The column is not one of the board’s');
  return stage.id;
}

/** A type of the actor's company, as the database has it; else `not_found`. */
async function companyTypeId(tx: Tx, actor: Actor, typeId: string): Promise<string> {
  const [type] = await tx
    .select({ id: taskTypes.id })
    .from(taskTypes)
    .where(and(eq(taskTypes.id, typeId), eq(taskTypes.companyId, actor.companyId)));
  if (!type) throw new AppError('not_found', 404);
  return type.id;
}

/**
 * Whether `actor` may create tasks on `boardId` now: sees it, has `tasks.create` and the board is
 * open. The same as `tasks.create` asks, without taking its locks.
 */
export async function mayCreateOn(tx: Tx, actor: Actor, boardId: string): Promise<boolean> {
  if (!(await canSeeBoard(tx, actor, boardId))) return false;
  if (!(await actorCan(tx, actor, 'tasks.create'))) return false;
  const lock = await lockStateOf(tx, boardId);
  return !lock.isLocked && !lock.teamIsLocked;
}

/**
 * The rule sent, checked against the board, with the database's ids and the saver. A target the
 * saver may not create on → `target_not_allowed` (422); a fixed board they cannot see →
 * `not_found`; no board of that name today that they see → `no_target_board` (422).
 */
async function ruleFromInput(
  tx: Tx,
  ctx: CommandContext,
  boardId: string,
  input: BoardAutomationBody,
): Promise<Omit<BoardAutomationRow, 'id' | 'companyId' | 'boardId' | 'createdAt' | 'updatedAt'>> {
  const { actor } = ctx;
  if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
  const isFixed = input.targetMode === 'fixed_board';
  if (isFixed && !(await canSeeBoard(tx, actor, input.targetBoardId!))) {
    throw new AppError('not_found', 404);
  }
  const rule = {
    name: input.name,
    isEnabled: input.isEnabled,
    triggerStageId: await stageOfBoard(tx, boardId, input.triggerStageId),
    taskTypeId: input.taskTypeId === null ? null : await companyTypeId(tx, actor, input.taskTypeId),
    targetMode: input.targetMode,
    targetNameStem: isFixed ? null : input.targetNameStem,
    targetBoardId: isFixed ? input.targetBoardId : null,
    createdTypeId: await companyTypeId(tx, actor, input.createdTypeId),
    missingEstimatePolicy: input.missingEstimatePolicy,
    savedBy: actor.userId,
  };
  const target = await resolveTargetBoard(tx, actor.companyId, rule, ctx.now);
  // A board of that name the saver cannot see is no board for them: its id never shows.
  if (target === null || !(await canSeeBoard(tx, actor, target.id))) {
    throw new AppError('no_target_board', 422);
  }
  if (!(await mayCreateOn(tx, actor, target.id))) {
    throw new AppError('target_not_allowed', 422, { boardId: target.id });
  }
  return { ...rule, targetBoardId: isFixed ? target.id : null };
}

function emitCreated(emit: Emit, rule: BoardAutomationRow) {
  emit({
    type: 'board.automation_created',
    entityType: 'board',
    entityId: rule.boardId,
    payload: { automationId: rule.id, after: eventFields(rule) },
  });
}

/**
 * Adds a rule to a board. Input: the rule (`boardAutomationBody`) and `boardId`. For the board's
 * admins and `boards.manage_rules`: a board the actor cannot see → `not_found`, otherwise →
 * `forbidden`; a column of another board → `validation`; more than `MAX_BOARD_AUTOMATIONS` →
 * `too_many_automations` (422); see `ruleFromInput` for the target. Emits
 * `board.automation_created`. Returns the rule.
 */
export const createBoardAutomation = defineCommand({
  name: 'boardAutomations.create',
  input: boardAutomationFields.extend({ boardId: idInput }).superRefine(checkBoardAutomationTarget),
  async run(tx, ctx, input, io): Promise<BoardAutomationRow> {
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.manage_rules');
    const [existing] = await tx
      .select({ total: count() })
      .from(boardAutomations)
      .where(eq(boardAutomations.boardId, board.id));
    if ((existing?.total ?? 0) >= MAX_BOARD_AUTOMATIONS) {
      throw new AppError('too_many_automations', 422);
    }
    const { boardId: _boardId, ...body } = input;
    const rule: BoardAutomationRow = {
      id: newId(),
      companyId: board.companyId,
      boardId: board.id,
      ...(await ruleFromInput(tx, ctx, board.id, body)),
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(boardAutomations).values(rule);
    emitCreated(io.emit, rule);
    return rule;
  },
});

/** The rule and its board, locked, for an actor who may change the board's rules. */
async function lockRuleFor(tx: Tx, actor: Actor, automationId: string) {
  const found = await readBoardAutomation(tx, actor.companyId, automationId);
  if (!found) throw new AppError('not_found', 404);
  const board = await lockBoardFor(tx, actor, found.boardId, 'boards.manage_rules');
  const [rule] = await tx
    .select()
    .from(boardAutomations)
    .where(eq(boardAutomations.id, found.id))
    .for('update');
  if (!rule) throw new AppError('not_found', 404);
  return { board, rule };
}

/** The fields of `after` that differ from `before`, on both sides. */
function changedFields(before: BoardAutomationRow, after: BoardAutomationRow) {
  const was = eventFields(before);
  const becomes = eventFields(after);
  const changedBefore: Partial<typeof was> = {};
  const changedAfter: Partial<typeof becomes> = {};
  for (const key of Object.keys(was) as (keyof typeof was)[]) {
    if (was[key] === becomes[key]) continue;
    Object.assign(changedBefore, { [key]: was[key] });
    Object.assign(changedAfter, { [key]: becomes[key] });
  }
  return { before: changedBefore, after: changedAfter };
}

/**
 * Replaces a rule with the one sent. Input: the rule and `id`. The same checks as create; the
 * saver becomes the one the rule acts as. Emits `board.automation_updated` with what changed,
 * nothing when nothing did. Returns the rule.
 */
export const updateBoardAutomation = defineCommand({
  name: 'boardAutomations.update',
  input: boardAutomationFields.extend({ id: idInput }).superRefine(checkBoardAutomationTarget),
  async run(tx, ctx, input, io): Promise<BoardAutomationRow> {
    const { board, rule: before } = await lockRuleFor(tx, ctx.actor, input.id);
    const { id: _id, ...body } = input;
    const after: BoardAutomationRow = {
      ...before,
      ...(await ruleFromInput(tx, ctx, board.id, body)),
      updatedAt: ctx.now,
    };
    const changes = changedFields(before, after);
    if (Object.keys(changes.after).length === 0) return before;
    await tx.update(boardAutomations).set(after).where(eq(boardAutomations.id, before.id));
    io.emit({
      type: 'board.automation_updated',
      entityType: 'board',
      entityId: board.id,
      payload: { automationId: before.id, ...changes },
    });
    return after;
  },
});

/**
 * Switches a rule on or off without saving the rest: the card's switch. The rule keeps the
 * person it acts as, so nobody's target is checked. Emits `board.automation_updated`.
 */
export const setBoardAutomationEnabled = defineCommand({
  name: 'boardAutomations.setEnabled',
  input: z.strictObject({ id: idInput, isEnabled: z.boolean() }),
  async run(tx, ctx, input, io): Promise<BoardAutomationRow> {
    const { board, rule } = await lockRuleFor(tx, ctx.actor, input.id);
    if (rule.isEnabled === input.isEnabled) return rule;
    const after = { ...rule, isEnabled: input.isEnabled, updatedAt: ctx.now };
    await tx
      .update(boardAutomations)
      .set({ isEnabled: input.isEnabled, updatedAt: ctx.now })
      .where(eq(boardAutomations.id, rule.id));
    io.emit({
      type: 'board.automation_updated',
      entityType: 'board',
      entityId: board.id,
      payload: {
        automationId: rule.id,
        before: { isEnabled: rule.isEnabled },
        after: { isEnabled: input.isEnabled },
      },
    });
    return after;
  },
});

/** Removes a rule; its run log goes with it. Emits `board.automation_deleted`. */
export const deleteBoardAutomation = defineCommand({
  name: 'boardAutomations.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io): Promise<{ boardId: string }> {
    const { board, rule } = await lockRuleFor(tx, ctx.actor, input.id);
    await tx.delete(boardAutomations).where(eq(boardAutomations.id, rule.id));
    io.emit({
      type: 'board.automation_deleted',
      entityType: 'board',
      entityId: board.id,
      payload: { automationId: rule.id, before: eventFields(rule) },
    });
    return { boardId: board.id };
  },
});
