// Board chain rules (spec §22, changed 2026-11-28): "when a task of type X is created on this
// board, its chain is Y then Z". Setting a board's rules, reading them, and applying them to a
// task: on create (`tasks.create`, `tasks.clone`) when asked with `applyChainRule`, and when the
// type of a task whose chain came from a rule changes while none of its follow-ups exists yet
// (`tasks.update`, also behind the bulk "Alterar tipo").
//
// Opt-in since 2026-11-29 (user decision): a rule never attaches by itself. The form's "Usar
// tarefas seguintes" is off by default; the importer and the Runrun.it-compatible layer never
// send `applyChainRule`, so they get only the chain they send.
//
// A rule is a §7 board rule with a single action ("set the follow-up chain"), kept in its own
// table until the general rule builder exists; then these rows become rules of that builder.
//
// Locks: `boards.setChainRules` locks the board for update. Creating a task holds its board
// shared, so a rule is never half-replaced under a new task. Rule rows are read with a locking
// read so a transaction sees the rules last committed, not its older snapshot.
import {
  boardChainRules,
  canSeeTaskTypes,
  taskFollowups,
  taskTypes,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  idInput,
  putChainRulesBody,
  type Actor,
  type ChainRuleInput,
  type ChainRuleResponse,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { lockBoardFor } from './boards.js';
import { defineCommand, type Emit } from './bus.js';
import { insertChainItems, type ChainItemRow, type ChainStep } from './chain.js';

/** A board's rule as the events name it: the trigger type and its steps. */
export type StoredRule = { triggerTypeId: string; followups: ChainStep[] };

/**
 * The chain the board's rule gives a new task of `typeId`, in order; null when the board has no
 * rule for that type (or the task has no type).
 */
export async function chainRuleFor(
  tx: Tx,
  boardId: string,
  typeId: string | null,
): Promise<ChainStep[] | null> {
  if (typeId === null) return null;
  const steps = await tx
    .select({
      typeId: boardChainRules.typeId,
      maxDurationMinutes: boardChainRules.maxDurationMinutes,
    })
    .from(boardChainRules)
    .where(and(eq(boardChainRules.boardId, boardId), eq(boardChainRules.triggerTypeId, typeId)))
    .orderBy(asc(boardChainRules.position))
    .for('share');
  return steps.length === 0 ? null : steps;
}

/**
 * Rule rows read in trigger-type order, one group per trigger type: its first row and its steps
 * in order.
 */
function groupByTrigger<Row extends { triggerTypeId: string }, Step>(
  rows: Row[],
  stepOf: (row: Row) => Step,
): { first: Row; steps: Step[] }[] {
  const groups: { first: Row; steps: Step[] }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last && last.first.triggerTypeId === row.triggerTypeId) {
      last.steps.push(stepOf(row));
    } else {
      groups.push({ first: row, steps: [stepOf(row)] });
    }
  }
  return groups;
}

/** The board's rules, by trigger type id, each with its steps in order. Locks them. */
export async function storedRules(tx: Tx, boardId: string): Promise<StoredRule[]> {
  const rows = await tx
    .select()
    .from(boardChainRules)
    .where(eq(boardChainRules.boardId, boardId))
    .orderBy(asc(boardChainRules.triggerTypeId), asc(boardChainRules.position))
    .for('update');
  const groups = groupByTrigger(rows, (row) => ({
    typeId: row.typeId,
    maxDurationMinutes: row.maxDurationMinutes,
  }));
  return groups.map(({ first, steps }) => ({
    triggerTypeId: first.triggerTypeId,
    followups: steps,
  }));
}

/**
 * The ids as the database has them, by the upper-case id sent (ids compare without regard to
 * case). Every id must be a type of the actor's company, else `not_found`.
 */
async function companyTypeIds(tx: Tx, actor: Actor, ids: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.map((typeId) => typeId.toUpperCase()))];
  if (wanted.length === 0) return new Map();
  if (!(await canSeeTaskTypes(tx, actor))) throw new AppError('not_found', 404);
  const rows = await tx
    .select({ id: taskTypes.id })
    .from(taskTypes)
    .where(and(eq(taskTypes.companyId, actor.companyId), inArray(taskTypes.id, wanted)));
  const byUpper = new Map(rows.map((row) => [row.id.toUpperCase(), row.id]));
  if (wanted.some((typeId) => !byUpper.has(typeId))) throw new AppError('not_found', 404);
  return byUpper;
}

/** The rules sent, with the database's ids, in the order `storedRules` reads them back. */
function normalisedRules(rules: ChainRuleInput[], idOf: Map<string, string>): StoredRule[] {
  const dbId = (typeId: string) => idOf.get(typeId.toUpperCase())!;
  return rules
    .map((rule) => ({
      triggerTypeId: dbId(rule.triggerTypeId),
      followups: rule.followups.map((step) => ({
        typeId: dbId(step.typeId),
        maxDurationMinutes: step.maxDurationMinutes,
      })),
    }))
    .sort((a, b) => (a.triggerTypeId < b.triggerTypeId ? -1 : 1));
}

/**
 * Replaces every chain rule of a board. Input: `{ boardId, rules }` (see `putChainRulesBody`).
 * Needs `boards.manage_rules` at a reach that covers the board: a board the actor cannot see →
 * `not_found`, otherwise → `forbidden`; a type that is not the company's → `not_found`. Emits
 * `board.chain_rules_set` with every rule before and after; the rules the board already has emit
 * nothing.
 *
 * Tasks already created keep their chain: a rule is applied when a task is created with
 * `applyChainRule`, or when the type of a task whose chain is a rule's changes while none of its
 * follow-ups exists.
 */
export const setChainRules = defineCommand({
  name: 'boards.setChainRules',
  input: putChainRulesBody.extend({ boardId: idInput }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.manage_rules');
    const idOf = await companyTypeIds(
      tx,
      ctx.actor,
      input.rules.flatMap((rule) => [
        rule.triggerTypeId,
        ...rule.followups.map((step) => step.typeId),
      ]),
    );
    const before = await storedRules(tx, board.id);
    const after = normalisedRules(input.rules, idOf);
    await replaceChainRules(tx, io.emit, board, { before, after }, ctx.now);
  },
});

/**
 * Writes `after` as the board's chain rules in place of `before` (what `storedRules` read, with
 * the board locked) and emits `board.chain_rules_set`; nothing when they are the same. `after`
 * must be sorted by trigger type id, as `storedRules` reads them back. Also used by the copy of a
 * board's automations (automation-copy.ts).
 */
export async function replaceChainRules(
  tx: Tx,
  emit: Emit,
  board: { id: string; companyId: string },
  rules: { before: StoredRule[]; after: StoredRule[] },
  now: Date,
): Promise<void> {
  const { before, after } = rules;
  if (JSON.stringify(before) === JSON.stringify(after)) return;

  await tx.delete(boardChainRules).where(eq(boardChainRules.boardId, board.id));
  const rows = after.flatMap((rule) =>
    rule.followups.map((step, position) => ({
      companyId: board.companyId,
      boardId: board.id,
      triggerTypeId: rule.triggerTypeId,
      position,
      typeId: step.typeId,
      maxDurationMinutes: step.maxDurationMinutes,
      createdAt: now,
    })),
  );
  if (rows.length > 0) await tx.insert(boardChainRules).values(rows);
  emit({
    type: 'board.chain_rules_set',
    entityType: 'board',
    entityId: board.id,
    payload: { before, after },
  });
}

/**
 * The board's rules for reading, by trigger type name, with the names and short names the
 * Automações screen and the new-task form show. The caller checks that the actor sees the board.
 */
export async function readChainRules(db: Db | Tx, boardId: string): Promise<ChainRuleResponse[]> {
  const trigger = alias(taskTypes, 'trigger_type');
  const rows = await db
    .select({
      triggerTypeId: boardChainRules.triggerTypeId,
      triggerTypeName: trigger.name,
      typeId: boardChainRules.typeId,
      typeName: taskTypes.name,
      shortName: taskTypes.shortName,
      maxDurationMinutes: boardChainRules.maxDurationMinutes,
    })
    .from(boardChainRules)
    .innerJoin(trigger, eq(trigger.id, boardChainRules.triggerTypeId))
    .innerJoin(taskTypes, eq(taskTypes.id, boardChainRules.typeId))
    .where(eq(boardChainRules.boardId, boardId))
    .orderBy(asc(trigger.name), asc(boardChainRules.triggerTypeId), asc(boardChainRules.position));

  const groups = groupByTrigger(rows, (row) => ({
    typeId: row.typeId,
    typeName: row.typeName,
    shortName: row.shortName,
    maxDurationMinutes: row.maxDurationMinutes,
  }));
  return groups.map(({ first, steps }) => ({
    triggerTypeId: first.triggerTypeId,
    triggerTypeName: first.triggerTypeName,
    followups: steps,
  }));
}

/** A chain item as `task.chain_set` names it. */
const asEventItem = ({ id, typeId, maxDurationMinutes, plannedTitle }: ChainItemRow) => ({
  id,
  typeId,
  maxDurationMinutes,
  ...(plannedTitle === null ? {} : { title: plannedTitle }),
});

/** Whether the chain's items already are these steps, in this order. */
function hasSteps(items: ChainItemRow[], steps: ChainStep[]): boolean {
  if (items.length !== steps.length) return false;
  return items.every(
    (item, index) =>
      item.typeId === steps[index]!.typeId &&
      item.maxDurationMinutes === steps[index]!.maxDurationMinutes &&
      item.plannedTitle === (steps[index]!.plannedTitle ?? null),
  );
}

/**
 * After a main task's type changed from `fromTypeId` to `toTypeId`: when its chain came from the
 * board's rule for the old type, sets it again from the rule for the new type (no rule: no
 * chain), while none of its follow-ups exists yet. Call with the task row locked. Emits
 * `task.chain_set` when the chain changes.
 *
 * "Came from the rule" is read as: the chain is still exactly the old type's rule. Rules are
 * opt-in (2026-11-29), so a task created without one, a chain sent with `POST /tasks` (the
 * importer, the API) or a chain changed since is never replaced. Read from the chain itself, not
 * a stored flag: a chain that a rule gave and nobody changed is the rule's, whoever asked for it.
 */
export async function reapplyChainRule(
  tx: Tx,
  emit: Emit,
  task: { id: string; companyId: string; boardId: string },
  types: { fromTypeId: string | null; toTypeId: string | null },
  now: Date,
): Promise<void> {
  const fromRule = await chainRuleFor(tx, task.boardId, types.fromTypeId);
  if (fromRule === null) return;

  // Locked, so `followups.create` (which locks the item first) either created its task before
  // this read, and the chain is kept, or waits and then finds its item gone.
  const current = await tx
    .select()
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, task.id))
    .orderBy(asc(taskFollowups.position))
    .for('update');
  if (current.some((item) => item.createdTaskId !== null)) return;
  if (!hasSteps(current, fromRule)) return;
  const wanted = (await chainRuleFor(tx, task.boardId, types.toTypeId)) ?? [];
  if (hasSteps(current, wanted)) return;

  await tx.delete(taskFollowups).where(eq(taskFollowups.taskId, task.id));
  const replaced = await insertChainItems(tx, task, wanted, now);
  emit({
    type: 'task.chain_set',
    entityType: 'task',
    entityId: task.id,
    payload: { before: current.map(asEventItem), after: replaced.map(asEventItem) },
  });
}
