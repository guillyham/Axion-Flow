// Board chain rules (spec §22, changed 2026-11-28): "when a task of type X is created on this
// board, its chain is Y then Z". Setting a board's rules, reading them, and the chain one gives a
// new task (`tasks.create`, `tasks.clone`).
//
// Every task the rule fits follows it (owner, 2026-12-11: "same behavior" as Criar em outro
// quadro; it was opt-in per task from 2026-11-29 until then): the tasks on the board when a rule is
// saved, changed or deleted (chain-rule-updates.ts), and one whose type or board changes
// (chain-rule-follow.ts). A task keeps steps of its own when they were changed on it, sent with it,
// or "Seguir a automação" was turned off in Nova tarefa.
//
// A rule is a §7 board rule with a single action ("set the follow-up chain"), kept in its own
// table until the general rule builder exists; then these rows become rules of that builder.
//
// Locks: `boards.setChainRules` locks the board for update, and every command that acts on a rule
// holds the board shared first (`holdChainRules`, `lockTargetStage`). Rule rows are read without a
// lock, in one statement, which sees one whole version of them. A locking read would not: a save
// deletes the rows and writes others, so a read that waited for it finds the old ones gone, misses
// the new ones, and takes the rule for a deleted one (2026-12-11).
import { boardChainRules, canSeeTaskTypes, taskTypes, type Db, type Tx } from '@rr/db';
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
import { requestChainRuleUpdate } from './chain-rule-updates.js';
import type { ChainStep } from './chain.js';

/** A board's rule as the events name it: the trigger type and its steps. */
export type StoredRule = { triggerTypeId: string; followups: ChainStep[] };

/**
 * The chain the board's rule gives a new task of `typeId`, in order; null when the board has no
 * rule for that type (or the task has no type). A command that writes by it holds the rules first
 * (see Locks above).
 */
export async function chainRuleFor(
  tx: Db | Tx,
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
    .orderBy(asc(boardChainRules.position));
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
 * The board's existing tasks are brought in line afterwards, by the worker (chain-rule-updates.ts).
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
    await replaceChainRules(tx, io.emit, board, { before, after }, ctx);
  },
});

/**
 * Writes `after` as the board's chain rules in place of `before` (what `storedRules` read, with
 * the board locked), emits `board.chain_rules_set` and asks for the board's tasks to be brought in
 * line with them; nothing when they are the same. `after`
 * must be sorted by trigger type id, as `storedRules` reads them back. Also used by the copy of a
 * board's automations (automation-copy.ts).
 */
export async function replaceChainRules(
  tx: Tx,
  emit: Emit,
  board: { id: string; companyId: string },
  rules: { before: StoredRule[]; after: StoredRule[] },
  { actor, now }: { actor: Actor; now: Date },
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
  await requestChainRuleUpdate(tx, board, actor, now);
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
      workKind: taskTypes.workKind,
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
    workKind: row.workKind,
    maxDurationMinutes: row.maxDurationMinutes,
  }));
  return groups.map(({ first, steps }) => ({
    triggerTypeId: first.triggerTypeId,
    triggerTypeName: first.triggerTypeName,
    followups: steps,
  }));
}
