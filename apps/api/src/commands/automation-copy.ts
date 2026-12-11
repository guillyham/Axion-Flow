// Copying a board's automations to another board (user request 2026-11-29: "thinking ahead we
// will need a way to move these to a new board"). Sprints get a new board every cycle, and the
// rules must come along: the chain rules (Tarefas seguintes) and the column rules (Regras de
// colunas).
//
// - "Novo quadro" › "Copiar automações de": `boards.create` with `copyAutomationsFromBoardId`. A
//   new board has only its Backlog, so the source's columns come too (names, kinds, Abortada),
//   and its rules then find their columns. A renamed Backlog lends the new one its name.
// - Automações › "Copiar de outro quadro…": `boards.copyAutomations`, replacing the board's rules
//   or adding to them.
//
// A column rule finds its column by name (ignoring case and spaces at the ends); a rule whose
// column the board has no column of that name for is skipped and listed in the answer. Adding
// keeps the board's own chain rule for a type that has one, and lists the source's as skipped;
// a column rule the board already has exactly is not added twice.
import { assertCanSee, boardStages, type Tx } from '@rr/db';
import {
  AppError,
  copyAutomationsBody,
  idInput,
  newId,
  positionBetween,
  type Actor,
  type AutomationCopyMode,
  type AutomationCopyReport,
} from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import { lockBoardFor, stageCreated, type StageRow } from './boards.js';
import { defineCommand, type Emit } from './bus.js';
import { readOrganizeOrder, saveOrganizeOrder } from './organize-order.js';
import { tasksOffTheirChainRule } from './chain-rule-updates.js';
import { readChainRules, replaceChainRules, storedRules, type StoredRule } from './chain-rules.js';
import {
  addColumnRule,
  deleteColumnRuleRows,
  storedColumnRules,
  type StoredColumnRule,
} from './column-rules.js';

type TargetBoard = { id: string; companyId: string };

/** A column name as two boards compare it: "Entregue", " entregue " and "ENTREGUE" are one. */
function columnKey(name: string): string {
  return name.trim().toLocaleLowerCase('pt-BR');
}

function stagesOf(tx: Tx, boardId: string): Promise<StageRow[]> {
  return tx
    .select()
    .from(boardStages)
    .where(eq(boardStages.boardId, boardId))
    .orderBy(asc(boardStages.position));
}

/**
 * Since 2026-12-03 a Backlog can be renamed: the new board's Backlog takes the source's name, so
 * a sprint keeps it from board to board and a rule on that column finds it.
 */
async function renameBacklogLike(tx: Tx, emit: Emit, backlog: StageRow, name: string, now: Date) {
  if (backlog.name === name) return;
  await tx.update(boardStages).set({ name, updatedAt: now }).where(eq(boardStages.id, backlog.id));
  emit({
    type: 'board.stage_updated',
    entityType: 'board',
    entityId: backlog.boardId,
    payload: { stageId: backlog.id, before: { name: backlog.name }, after: { name } },
  });
}

/**
 * Gives a new board (only its Backlog so far) the source's other columns, in order, each with
 * its `board.stage_created`, and the source Backlog's name.
 */
async function copyColumns(
  tx: Tx,
  emit: Emit,
  source: string,
  target: TargetBoard,
  now: Date,
): Promise<void> {
  const existing = await stagesOf(tx, target.id);
  const backlog = existing.find((stage) => stage.isFixed);
  let previous = existing.at(-1)?.position ?? null;
  for (const stage of await stagesOf(tx, source)) {
    if (stage.isFixed) {
      if (backlog) await renameBacklogLike(tx, emit, backlog, stage.name, now);
      continue;
    }
    const copy: StageRow = {
      id: newId(),
      companyId: target.companyId,
      boardId: target.id,
      name: stage.name,
      position: positionBetween(previous, null),
      timeBehaviour: stage.timeBehaviour,
      isFixed: false,
      isAborted: stage.isAborted,
      // A sprint's next board keeps sorting the columns it sorted (Organizar coluna, 2026-12-09).
      isOrganizedAutomatically: stage.isOrganizedAutomatically,
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(boardStages).values(copy);
    emit(stageCreated(copy));
    previous = copy.position;
  }
}

/** The source's chain rules as `storedRules` names them, read without locking its rows. */
async function sourceChainRules(tx: Tx, source: string): Promise<StoredRule[]> {
  const rules = await readChainRules(tx, source);
  return rules
    .map((rule) => ({
      triggerTypeId: rule.triggerTypeId,
      followups: rule.followups.map(({ typeId, maxDurationMinutes }) => ({
        typeId,
        maxDurationMinutes,
      })),
    }))
    .sort((a, b) => (a.triggerTypeId < b.triggerTypeId ? -1 : 1));
}

/** Chain rules: the source's in place of the board's, or added for the types it has none for. */
async function copyChainRules(
  tx: Tx,
  emit: Emit,
  source: string,
  target: TargetBoard,
  mode: AutomationCopyMode,
  saved: { actor: Actor; now: Date },
): Promise<Pick<AutomationCopyReport, 'chainRulesCopied' | 'skippedChainRules'>> {
  const before = await storedRules(tx, target.id);
  const fromSource = await sourceChainRules(tx, source);
  if (mode === 'replace') {
    await replaceChainRules(tx, emit, target, { before, after: fromSource }, saved);
    return { chainRulesCopied: fromSource.length, skippedChainRules: [] };
  }

  const ruled = new Set(before.map((rule) => rule.triggerTypeId));
  const added = fromSource.filter((rule) => !ruled.has(rule.triggerTypeId));
  const after = [...before, ...added].sort((a, b) => (a.triggerTypeId < b.triggerTypeId ? -1 : 1));
  await replaceChainRules(tx, emit, target, { before, after }, saved);
  const names = await readChainRules(tx, source);
  const skippedChainRules = names
    .filter((rule) => ruled.has(rule.triggerTypeId))
    .map((rule) => ({ triggerTypeName: rule.triggerTypeName }));
  return { chainRulesCopied: added.length, skippedChainRules };
}

/** Whether two rules ask the same thing of the same column for the same types. */
function sameRule(a: StoredColumnRule, b: StoredColumnRule): boolean {
  const { ruleId: _a, ...restA } = a;
  const { ruleId: _b, ...restB } = b;
  return JSON.stringify(restA) === JSON.stringify(restB);
}

/** Column rules, each onto the board's column of the same name; the others are listed. */
async function copyColumnRules(
  tx: Tx,
  emit: Emit,
  source: string,
  target: TargetBoard,
  mode: AutomationCopyMode,
  now: Date,
): Promise<Pick<AutomationCopyReport, 'columnRulesCopied' | 'skippedColumnRules'>> {
  const existing = await storedColumnRules(tx, { boardId: target.id });
  if (mode === 'replace') {
    for (const rule of existing) await deleteColumnRuleRows(tx, emit, target.id, rule);
  }
  const kept = mode === 'replace' ? [] : existing;

  const sourceStageName = new Map((await stagesOf(tx, source)).map((s) => [s.id, s.name]));
  const targetStageId = new Map<string, string>();
  // The first column of a name wins, as a person reading the board left to right would pick.
  for (const stage of await stagesOf(tx, target.id)) {
    if (!targetStageId.has(columnKey(stage.name)))
      targetStageId.set(columnKey(stage.name), stage.id);
  }

  const report: Pick<AutomationCopyReport, 'columnRulesCopied' | 'skippedColumnRules'> = {
    columnRulesCopied: 0,
    skippedColumnRules: [],
  };
  for (const rule of await storedColumnRules(tx, { boardId: source })) {
    const stageName = sourceStageName.get(rule.stageId) ?? '';
    const stageId = targetStageId.get(columnKey(stageName));
    if (stageId === undefined) {
      report.skippedColumnRules.push({ stageName, requirement: rule.requirement });
      continue;
    }
    const copy: StoredColumnRule = { ...rule, ruleId: newId(), stageId };
    if (kept.some((other) => sameRule(other, copy))) continue;
    await addColumnRule(tx, emit, target, copy, now);
    report.columnRulesCopied += 1;
  }
  return report;
}

/**
 * Copies the automations of board `source` onto `target`, which the caller has locked and may
 * change. With `withColumns` (a new board), the source's columns come first, with their
 * Organizar coluna switch, and the source's Organizar coluna order, saved by `orderSavedBy`. The
 * caller checks that the actor sees the source.
 */
export async function copyAutomations(
  tx: Tx,
  emit: Emit,
  copy: {
    source: string;
    target: TargetBoard;
    mode: AutomationCopyMode;
    withColumns: boolean;
    orderSavedBy?: string | null;
  },
  saved: { actor: Actor; now: Date },
): Promise<AutomationCopyReport> {
  const { source, target, mode } = copy;
  const { now } = saved;
  if (copy.withColumns) {
    await copyColumns(tx, emit, source, target, now);
    if (copy.orderSavedBy) {
      const order = await readOrganizeOrder(tx, source);
      const save = { boardId: target.id, companyId: target.companyId, order, now };
      await saveOrganizeOrder(tx, emit, { ...save, setBy: copy.orderSavedBy });
    }
  }
  const chain = await copyChainRules(tx, emit, source, target, mode, saved);
  const columns = await copyColumnRules(tx, emit, source, target, mode, now);
  const tasksToUpdate = (await tasksOffTheirChainRule(tx, target.id)).length;
  return { ...chain, ...columns, tasksToUpdate };
}

/**
 * Automações › "Copiar de outro quadro…": brings board `fromBoardId`'s chain and column rules into
 * board `boardId`, replacing its own (`replace`) or adding to them (`add`). Input
 * `{ boardId, fromBoardId, mode }`. Needs `boards.manage_rules` on `boardId` (or being its admin);
 * a board the actor cannot see → `not_found`; the same board twice → `validation`. Emits
 * `board.chain_rules_set` when the chain rules change and one `board.column_rule_*` per rule.
 * Returns what was copied and what was left out.
 */
export const copyBoardAutomations = defineCommand({
  name: 'boards.copyAutomations',
  input: copyAutomationsBody.extend({ boardId: idInput }),
  async run(tx, ctx, input, io) {
    const target = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.manage_rules');
    await assertCanSee('board', tx, ctx.actor, input.fromBoardId);
    if (input.fromBoardId.toUpperCase() === target.id.toUpperCase()) {
      throw new AppError('validation', 400, {
        issues: [{ path: 'fromBoardId', message: 'A board cannot copy from itself' }],
      });
    }
    return copyAutomations(
      tx,
      io.emit,
      { source: input.fromBoardId, target, mode: input.mode, withColumns: false },
      ctx,
    );
  },
});
