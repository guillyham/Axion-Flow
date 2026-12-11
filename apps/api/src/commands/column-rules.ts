// Board column rules ("Regras de colunas", user request 2026-11-29): what a task needs before it
// may enter a column, such as "an attachment .sql" to enter Entregue.
//
// - Rules are added, changed and removed one at a time by whoever has `boards.manage_rules` on the
//   board (the same switch as the chain rules), each with its `board.column_rule_*` event.
// - `checkColumnRules` is asked by `tasks.move`, the one command every way into a column goes
//   through (a drop, Entregar, play, the stage stepper, a move to another board, the bulk actions,
//   the API). A task that does not meet every rule of the column that applies to its type is
//   refused with `column_requirements_unmet`, naming what is missing. Someone whose profile has
//   "Mover tarefas sem cumprir os requisitos" may send `overrideColumnRules` after confirming; the
//   move then goes through and `task.column_rules_bypassed` records which rules were not met.
//
// Locks: the rule commands lock the board (lock order step 1). `tasks.move` reads the rules after
// locking the stage and the task; a rule changed meanwhile waits for the board lock, which a move
// never takes, so a move sees the rules as last committed (READ COMMITTED, bus.ts).
import {
  boardColumnRules,
  boardColumnRuleTaskTypes,
  boardStages,
  canSeeTaskTypes,
  requiredAttachmentExtensions,
  taskTypes,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  columnRuleBody,
  idInput,
  newId,
  type Actor,
  type ColumnRequirementsUnmetDetails,
  type ColumnRuleInput,
  type ColumnRuleRequirement,
  type ColumnRuleResponse,
  type UnmetColumnRule,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { lockBoardFor } from './boards.js';
import { defineCommand, type Emit } from './bus.js';
import { actorCan, assertCan } from './permissions.js';
import { unmetRuleIds } from './column-rule-conditions.js';

/** A rule as the events and the copy name it. */
export type StoredColumnRule = {
  ruleId: string;
  stageId: string;
  requirement: ColumnRuleRequirement;
  /** Null: every task type. Sorted, so two rules compare as text. */
  taskTypeIds: string[] | null;
};

/** The permission that lets a person move a task in anyway, after confirming. */
const OVERRIDE_PERMISSION = 'tasks.move_without_requirements' as const;

/** The board's rules, oldest first, or the one rule `ruleId` when given. */
export async function storedColumnRules(
  db: Db | Tx,
  where: { boardId: string } | { ruleId: string },
): Promise<StoredColumnRule[]> {
  const rules = await db
    .select()
    .from(boardColumnRules)
    .where(
      'boardId' in where
        ? eq(boardColumnRules.boardId, where.boardId)
        : eq(boardColumnRules.id, where.ruleId),
    )
    .orderBy(asc(boardColumnRules.createdAt), asc(boardColumnRules.id));
  if (rules.length === 0) return [];
  const ruleIds = rules.map((rule) => rule.id);
  const extensions = await db
    .select()
    .from(requiredAttachmentExtensions)
    .where(inArray(requiredAttachmentExtensions.ruleId, ruleIds))
    .orderBy(asc(requiredAttachmentExtensions.extension));
  const types = await db
    .select()
    .from(boardColumnRuleTaskTypes)
    .where(inArray(boardColumnRuleTaskTypes.ruleId, ruleIds))
    .orderBy(asc(boardColumnRuleTaskTypes.taskTypeId));

  return rules.map((rule) => ({
    ruleId: rule.id,
    stageId: rule.stageId,
    requirement:
      rule.requirement === 'description_text'
        ? { kind: 'description_text', text: rule.requiredText! }
        : {
            kind: 'attachment_extension',
            extensions: extensions
              .filter((row) => row.ruleId === rule.id)
              .map((row) => row.extension),
          },
    taskTypeIds: rule.isForEveryTaskType
      ? null
      : types.filter((row) => row.ruleId === rule.id).map((row) => row.taskTypeId),
  }));
}

/** The rule's fields as its events carry them (no id). */
function eventFields({ stageId, requirement, taskTypeIds }: StoredColumnRule) {
  return { stageId, requirement, taskTypeIds };
}

/** Writes a rule's rows (the rule, its extensions, its types). */
async function insertRule(
  tx: Tx,
  companyId: string,
  boardId: string,
  rule: StoredColumnRule,
  now: Date,
): Promise<void> {
  await tx.insert(boardColumnRules).values({
    id: rule.ruleId,
    companyId,
    boardId,
    stageId: rule.stageId,
    requirement: rule.requirement.kind,
    requiredText: rule.requirement.kind === 'description_text' ? rule.requirement.text : null,
    isForEveryTaskType: rule.taskTypeIds === null,
    createdAt: now,
    updatedAt: now,
  });
  await insertRuleDetails(tx, rule);
}

async function insertRuleDetails(tx: Tx, rule: StoredColumnRule): Promise<void> {
  if (rule.requirement.kind === 'attachment_extension' && rule.requirement.extensions.length > 0) {
    await tx
      .insert(requiredAttachmentExtensions)
      .values(rule.requirement.extensions.map((extension) => ({ ruleId: rule.ruleId, extension })));
  }
  if (rule.taskTypeIds !== null) {
    await tx
      .insert(boardColumnRuleTaskTypes)
      .values(rule.taskTypeIds.map((taskTypeId) => ({ ruleId: rule.ruleId, taskTypeId })));
  }
}

/** Adds a rule to a board and emits `board.column_rule_created`. */
export async function addColumnRule(
  tx: Tx,
  emit: Emit,
  board: { id: string; companyId: string },
  rule: StoredColumnRule,
  now: Date,
): Promise<void> {
  await insertRule(tx, board.companyId, board.id, rule, now);
  emit({
    type: 'board.column_rule_created',
    entityType: 'board',
    entityId: board.id,
    payload: { ruleId: rule.ruleId, after: eventFields(rule) },
  });
}

/** Removes a rule and emits `board.column_rule_deleted`. */
export async function deleteColumnRuleRows(
  tx: Tx,
  emit: Emit,
  boardId: string,
  rule: StoredColumnRule,
): Promise<void> {
  await tx.delete(boardColumnRules).where(eq(boardColumnRules.id, rule.ruleId));
  emit({
    type: 'board.column_rule_deleted',
    entityType: 'board',
    entityId: boardId,
    payload: { ruleId: rule.ruleId, before: eventFields(rule) },
  });
}

/** The stage, when it is one of the board's; else `validation` on `stageId`. */
async function stageOfBoard(tx: Tx, boardId: string, stageId: string): Promise<string> {
  const [stage] = await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.id, stageId), eq(boardStages.boardId, boardId)));
  if (!stage) {
    throw new AppError('validation', 400, {
      issues: [{ path: 'stageId', message: 'The column is not one of the board’s' }],
    });
  }
  return stage.id;
}

/** The types as the database has them, sorted; a type not of the company → `not_found`. */
async function companyTypeIds(tx: Tx, actor: Actor, typeIds: string[] | null) {
  if (typeIds === null) return null;
  if (!(await canSeeTaskTypes(tx, actor))) throw new AppError('not_found', 404);
  const wanted = typeIds.map((typeId) => typeId.toUpperCase());
  const rows = await tx
    .select({ id: taskTypes.id })
    .from(taskTypes)
    .where(and(eq(taskTypes.companyId, actor.companyId), inArray(taskTypes.id, wanted)));
  if (rows.length !== wanted.length) throw new AppError('not_found', 404);
  return rows.map((row) => row.id).sort();
}

/** The rule sent, checked against the board, with the database's ids. */
async function ruleFromInput(
  tx: Tx,
  actor: Actor,
  boardId: string,
  ruleId: string,
  input: ColumnRuleInput,
): Promise<StoredColumnRule> {
  return {
    ruleId,
    stageId: await stageOfBoard(tx, boardId, input.stageId),
    requirement:
      input.requirement.kind === 'description_text'
        ? input.requirement
        : { kind: 'attachment_extension', extensions: [...input.requirement.extensions].sort() },
    taskTypeIds: await companyTypeIds(tx, actor, input.taskTypeIds),
  };
}

/**
 * Adds a column rule to a board. Input: `{ boardId, stageId, requirement, taskTypeIds }` (see
 * `columnRuleBody`). Needs `boards.manage_rules` at a reach that covers the board: a board the
 * actor cannot see → `not_found`, otherwise → `forbidden`; a column of another board →
 * `validation`; a type not of the company → `not_found`. Emits `board.column_rule_created`. Returns
 * the rule's id.
 */
export const createColumnRule = defineCommand({
  name: 'boards.createColumnRule',
  input: columnRuleBody.extend({ boardId: idInput }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.manage_rules');
    const rule = await ruleFromInput(tx, ctx.actor, board.id, newId(), input);
    await addColumnRule(tx, io.emit, board, rule, ctx.now);
    return { ruleId: rule.ruleId, boardId: board.id };
  },
});

/** The rule and its board, locked for an actor who may change the board's rules. */
async function lockRuleFor(tx: Tx, actor: Actor, ruleId: string) {
  const [row] = await tx
    .select({ boardId: boardColumnRules.boardId })
    .from(boardColumnRules)
    .where(and(eq(boardColumnRules.id, ruleId), eq(boardColumnRules.companyId, actor.companyId)));
  if (!row) throw new AppError('not_found', 404);
  const board = await lockBoardFor(tx, actor, row.boardId, 'boards.manage_rules');
  const [rule] = await storedColumnRules(tx, { ruleId });
  if (!rule) throw new AppError('not_found', 404);
  return { board, rule };
}

/** The fields of `after` that differ from `before`, on both sides. */
function changedRuleFields(before: StoredColumnRule, after: StoredColumnRule) {
  const was = eventFields(before);
  const becomes = eventFields(after);
  const changedBefore: Partial<typeof was> = {};
  const changedAfter: Partial<typeof becomes> = {};
  for (const key of Object.keys(was) as (keyof typeof was)[]) {
    if (JSON.stringify(was[key]) === JSON.stringify(becomes[key])) continue;
    Object.assign(changedBefore, { [key]: was[key] });
    Object.assign(changedAfter, { [key]: becomes[key] });
  }
  return { before: changedBefore, after: changedAfter };
}

/**
 * Replaces a column rule with what is sent. Input: `{ ruleId, ...columnRuleBody }`. Same checks
 * as creating; a rule of a board the actor cannot see → `not_found`. Emits
 * `board.column_rule_updated` with what changed; nothing when nothing did.
 */
export const updateColumnRule = defineCommand({
  name: 'boards.updateColumnRule',
  input: columnRuleBody.extend({ ruleId: idInput }),
  async run(tx, ctx, input, io) {
    const { board, rule } = await lockRuleFor(tx, ctx.actor, input.ruleId);
    const next = await ruleFromInput(tx, ctx.actor, board.id, rule.ruleId, input);
    const changes = changedRuleFields(rule, next);
    if (Object.keys(changes.after).length === 0) return { boardId: board.id };

    await tx
      .update(boardColumnRules)
      .set({
        stageId: next.stageId,
        requirement: next.requirement.kind,
        requiredText: next.requirement.kind === 'description_text' ? next.requirement.text : null,
        isForEveryTaskType: next.taskTypeIds === null,
        updatedAt: ctx.now,
      })
      .where(eq(boardColumnRules.id, rule.ruleId));
    await tx
      .delete(requiredAttachmentExtensions)
      .where(eq(requiredAttachmentExtensions.ruleId, rule.ruleId));
    await tx
      .delete(boardColumnRuleTaskTypes)
      .where(eq(boardColumnRuleTaskTypes.ruleId, rule.ruleId));
    await insertRuleDetails(tx, next);
    io.emit({
      type: 'board.column_rule_updated',
      entityType: 'board',
      entityId: board.id,
      payload: { ruleId: rule.ruleId, ...changes },
    });
    return { boardId: board.id };
  },
});

/** Removes a column rule. Input: `{ ruleId }`. Emits `board.column_rule_deleted`. */
export const deleteColumnRule = defineCommand({
  name: 'boards.deleteColumnRule',
  input: z.strictObject({ ruleId: idInput }),
  async run(tx, ctx, input, io) {
    const { board, rule } = await lockRuleFor(tx, ctx.actor, input.ruleId);
    await deleteColumnRuleRows(tx, io.emit, board.id, rule);
    return { boardId: board.id };
  },
});

/**
 * Removes the rules of a column about to be removed, each with its event, so the history says
 * where they went (the foreign key would remove them silently). Call with the board locked.
 */
export async function deleteRulesOfStage(
  tx: Tx,
  emit: Emit,
  boardId: string,
  stageId: string,
): Promise<void> {
  const rules = await storedColumnRules(tx, { boardId });
  for (const rule of rules.filter((each) => each.stageId === stageId)) {
    await deleteColumnRuleRows(tx, emit, boardId, rule);
  }
}

/**
 * The board's rules for reading, in column order then oldest first, with the column's and the
 * types' names the Automações screen shows. The caller checks that the actor sees the board.
 */
export async function readColumnRules(db: Db | Tx, boardId: string): Promise<ColumnRuleResponse[]> {
  const rules = await storedColumnRules(db, { boardId });
  const stages = await db
    .select({ id: boardStages.id, name: boardStages.name, position: boardStages.position })
    .from(boardStages)
    .where(eq(boardStages.boardId, boardId));
  const typeIds = [...new Set(rules.flatMap((rule) => rule.taskTypeIds ?? []))];
  const types =
    typeIds.length === 0
      ? []
      : await db
          .select({ id: taskTypes.id, name: taskTypes.name })
          .from(taskTypes)
          .where(inArray(taskTypes.id, typeIds));
  const stageOf = new Map(stages.map((stage) => [stage.id, stage]));
  const typeName = new Map(types.map((type) => [type.id, type.name]));

  // In column order; within a column, oldest first (the order `storedColumnRules` reads them).
  const columnPosition = (rule: StoredColumnRule) => stageOf.get(rule.stageId)?.position ?? '';
  const ordered = rules
    .map((rule, age) => ({ rule, age }))
    .sort((a, b) => {
      const byColumn = compareText(columnPosition(a.rule), columnPosition(b.rule));
      return byColumn !== 0 ? byColumn : a.age - b.age;
    });
  return ordered.map(({ rule }) => ({
    id: rule.ruleId,
    stageId: rule.stageId,
    stageName: stageOf.get(rule.stageId)?.name ?? '',
    requirement: rule.requirement,
    taskTypes:
      rule.taskTypeIds === null
        ? null
        : rule.taskTypeIds
            .map((id) => ({ id, name: typeName.get(id) ?? '' }))
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
  }));
}

/** Position keys order byte by byte (`positionBetween`), not by locale. */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// ---- Enforcement -------------------------------------------------------------------------------

/** Whether the rule is for a task of this type: every type, or one of the rule's. */
function appliesTo(rule: StoredColumnRule, taskTypeId: string | null): boolean {
  if (rule.taskTypeIds === null) return true;
  if (taskTypeId === null) return false;
  return rule.taskTypeIds.some((id) => id.toUpperCase() === taskTypeId.toUpperCase());
}

/**
 * The rules of the column `stageId` that apply to the task's type and that it does not meet.
 * Files on its comments count too: they are the task's files.
 */
export async function unmetColumnRules(
  tx: Tx,
  task: { id: string; boardId: string; typeId: string | null },
  stageId: string,
): Promise<UnmetColumnRule[]> {
  const [first] = await tx
    .select({ id: boardColumnRules.id })
    .from(boardColumnRules)
    .where(eq(boardColumnRules.stageId, stageId))
    .limit(1);
  if (!first) return [];

  const [stage] = await tx
    .select({ boardId: boardStages.boardId })
    .from(boardStages)
    .where(eq(boardStages.id, stageId));
  if (!stage) return [];
  const rules = (await storedColumnRules(tx, { boardId: stage.boardId })).filter(
    (rule) => rule.stageId === stageId && appliesTo(rule, task.typeId),
  );
  if (rules.length === 0) return [];

  const unmet = new Set(
    (await unmetRuleIds(tx, task.id, stage.boardId, stageId)).map((rule) => rule.id),
  );
  return rules
    .filter((rule) => unmet.has(rule.ruleId))
    .map((rule) => ({ ruleId: rule.ruleId, requirement: rule.requirement }));
}

/**
 * Asked by `tasks.move` before a task enters a column it is not in. Returns the rules it does not
 * meet that the actor chose to override (empty when it meets them all), for
 * `task.column_rules_bypassed`. A task that does not meet them is refused with
 * `column_requirements_unmet` (422) unless `override` is set; `override` without "Mover tarefas
 * sem cumprir os requisitos" → `forbidden`.
 */
export async function checkColumnRules(
  tx: Tx,
  actor: Actor,
  task: { id: string; boardId: string; typeId: string | null },
  stage: { id: string; boardId: string },
  override: boolean,
): Promise<UnmetColumnRule[]> {
  const unmet = await unmetColumnRules(tx, task, stage.id);
  if (unmet.length === 0) return [];
  if (override) {
    await assertCan(tx, actor, OVERRIDE_PERMISSION);
    return unmet;
  }
  const [named] = await tx
    .select({ name: boardStages.name })
    .from(boardStages)
    .where(eq(boardStages.id, stage.id));
  const details: ColumnRequirementsUnmetDetails = {
    stageId: stage.id,
    stageName: named?.name ?? '',
    unmet,
    canOverride: await actorCan(tx, actor, OVERRIDE_PERMISSION),
  };
  const missing = unmet
    .map(({ requirement }) =>
      requirement.kind === 'description_text'
        ? `description containing ${requirement.text}`
        : `attachment ${requirement.extensions.join(' or ')}`,
    )
    .join('; ');
  throw new AppError(
    'column_requirements_unmet',
    422,
    details,
    `To enter ${details.stageName}, the task needs ${missing}`,
  );
}

/** Records the rules a move went past (`checkColumnRules` returned them). */
export function emitBypassed(
  emit: Emit,
  taskId: string,
  stageId: string,
  bypassed: UnmetColumnRule[],
): void {
  if (bypassed.length === 0) return;
  emit({
    type: 'task.column_rules_bypassed',
    entityType: 'task',
    entityId: taskId,
    payload: { stageId, rules: bypassed },
  });
}
