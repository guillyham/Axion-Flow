// Where a board rule "Criar em outro quadro" creates its task, and which tasks it creates
// (docs/design/automations/cross-board-chain.md §2 and §3; owner answers 2026-12-03).
//
// "Sprint atual": among the boards whose names start with the rule's stem ("Sprint"), the sprint
// board (`is_sprint`) whose dates include the delivery day in the company's time zone; with none,
// the highest-numbered board of that stem, the same order the board switcher uses
// (apps/web/src/components/boardOrder.ts). Locked boards take no new tasks, so they are never the
// target. The rows: the rule's own type, then the target board's Tarefas seguintes for that type.
//
// A task may choose another board in its Planejamento (owner request 2026-12-03); that board then
// stands in for the rule's target for this task only (`targetForTask`). It may also change the
// steps after the rule's task, for itself only (owner, 2026-12-10; `plannedRowsOf`).
import {
  boards,
  boardStages,
  taskPlannedSteps,
  taskPlannedTargets,
  taskTypes,
  type Db,
  type Tx,
} from '@rr/db';
import {
  localDate,
  type BoardAutomationRow,
  type BoardAutomationTargetBoard,
  type BoardAutomationTargetMode,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { chainRuleFor } from './chain-rules.js';
import { companyTimeZone } from './company-time-zone.js';

/** The parts of a rule that say where it creates. */
export type RuleTarget = {
  targetMode: BoardAutomationTargetMode;
  targetNameStem: string | null;
  targetBoardId: string | null;
};

type CandidateBoard = BoardAutomationTargetBoard & { isSprint: boolean; isLocked: boolean };

/** A number at the very end of a name, after the name it numbers: "Sprint 161" → 161. */
const TRAILING_NUMBER = /^(.*?)\s*(\d+)$/;

/** The name without its trailing number, and that number (null when there is none). */
export function splitTrailingNumber(name: string): { stem: string; number: number | null } {
  const found = TRAILING_NUMBER.exec(name.trim());
  if (!found) return { stem: name.trim(), number: null };
  return { stem: found[1] ?? '', number: Number(found[2]) };
}

/** Case and accents ignored, as the board switcher compares names. */
function sameStem(left: string, right: string): boolean {
  return left.localeCompare(right, 'pt-BR', { sensitivity: 'base' }) === 0;
}

/** Whether `day` (YYYY-MM-DD) falls within the sprint's dates, both ends included. */
function coversDay(board: CandidateBoard, day: string): boolean {
  if (!board.isSprint || board.sprintStartsOn === null || board.sprintEndsOn === null) return false;
  return board.sprintStartsOn <= day && day <= board.sprintEndsOn;
}

/**
 * The current sprint among `candidates` (boards of the stem, open): the sprint covering `day`,
 * the highest-numbered of them should two overlap; otherwise the highest-numbered board.
 */
export function pickCurrentSprint(
  candidates: readonly CandidateBoard[],
  day: string,
): CandidateBoard | null {
  const byNumberDescending = [...candidates].sort(
    (left, right) =>
      (splitTrailingNumber(right.name).number ?? -1) -
        (splitTrailingNumber(left.name).number ?? -1) || left.id.localeCompare(right.id),
  );
  const covering = byNumberDescending.find((board) => coversDay(board, day));
  return covering ?? byNumberDescending[0] ?? null;
}

function shown(board: CandidateBoard): BoardAutomationTargetBoard {
  return {
    id: board.id,
    name: board.name,
    sprintStartsOn: board.sprintStartsOn,
    sprintEndsOn: board.sprintEndsOn,
  };
}

const boardFields = {
  id: boards.id,
  name: boards.name,
  isSprint: boards.isSprint,
  isLocked: boards.isLocked,
  sprintStartsOn: boards.sprintStartsOn,
  sprintEndsOn: boards.sprintEndsOn,
};

/**
 * The board the rule would create on at `at`, or null when there is none (no board of that
 * stem, or the fixed board removed or locked). Every board of the company is a candidate here;
 * whether the rule's saver may create there is checked when it runs.
 */
export async function resolveTargetBoard(
  db: Db | Tx,
  companyId: string,
  rule: RuleTarget,
  at: Date,
): Promise<BoardAutomationTargetBoard | null> {
  if (rule.targetMode === 'fixed_board') {
    if (rule.targetBoardId === null) return null;
    const [board] = await db
      .select(boardFields)
      .from(boards)
      .where(and(eq(boards.id, rule.targetBoardId), eq(boards.companyId, companyId)));
    return board && !board.isLocked ? shown(board) : null;
  }
  const stem = rule.targetNameStem;
  if (stem === null) return null;
  const companyBoards = await db
    .select(boardFields)
    .from(boards)
    .where(and(eq(boards.companyId, companyId), eq(boards.isLocked, false)));
  const candidates = companyBoards.filter((board) =>
    sameStem(splitTrailingNumber(board.name).stem, stem),
  );
  const day = localDate(at, await companyTimeZone(db, companyId));
  const current = pickCurrentSprint(candidates, day);
  return current ? shown(current) : null;
}

/** Where a rule creates for one task: the board chosen on the task, or the rule's own target. */
export type TaskTarget = {
  /** Where the task goes; null when nowhere (the chosen board locked, or the rule's target none). */
  target: BoardAutomationTargetBoard | null;
  /** The rule's own target at that time. */
  ruleTarget: BoardAutomationTargetBoard | null;
  /** The board the task chose in Planejamento; null when it keeps the rule's. */
  chosenBoardId: string | null;
};

/** The board chosen in the task's Planejamento for the rule, or null when it keeps the rule's. */
export async function chosenTargetBoardId(
  db: Db | Tx,
  taskId: string,
  automationId: string,
): Promise<string | null> {
  const [chosen] = await db
    .select({ boardId: taskPlannedTargets.targetBoardId })
    .from(taskPlannedTargets)
    .where(
      and(eq(taskPlannedTargets.taskId, taskId), eq(taskPlannedTargets.automationId, automationId)),
    );
  return chosen?.boardId ?? null;
}

/**
 * Where the rule creates for the task at `at`. A rule being written in Simular has no id yet,
 * so no task has chosen a board for it. A chosen board that is locked by then is nowhere, as a
 * locked fixed board is: the run creates nothing and says so rather than going somewhere else.
 */
export async function targetForTask(
  db: Db | Tx,
  companyId: string,
  rule: RuleTarget & { id?: string },
  taskId: string,
  at: Date,
): Promise<TaskTarget> {
  const ruleTarget = await resolveTargetBoard(db, companyId, rule, at);
  const chosenId = rule.id === undefined ? null : await chosenTargetBoardId(db, taskId, rule.id);
  if (chosenId === null) return { target: ruleTarget, ruleTarget, chosenBoardId: null };
  const chosen = {
    targetMode: 'fixed_board' as const,
    targetNameStem: null,
    targetBoardId: chosenId,
  };
  const target = await resolveTargetBoard(db, companyId, chosen, at);
  return { target, ruleTarget, chosenBoardId: chosenId };
}

/** The target board's first column: where a new task goes (its Backlog, while it has one). */
export async function firstStageOf(db: Db | Tx, boardId: string) {
  const [stage] = await db
    .select({ id: boardStages.id, name: boardStages.name })
    .from(boardStages)
    .where(eq(boardStages.boardId, boardId))
    .orderBy(asc(boardStages.position))
    .limit(1);
  return stage ?? null;
}

/**
 * The tasks the rule creates, in order: one of `createdTypeId`, then the target board's chain for
 * that type (cross-board-chain.md §3). Without a target board, only the created type.
 */
export async function rowsOf(
  tx: Tx,
  createdTypeId: string,
  targetBoardId: string | null,
): Promise<BoardAutomationRow[]> {
  return namedRows(tx, [createdTypeId, ...(await boardStepsOf(tx, createdTypeId, targetBoardId))]);
}

/** The target board's Tarefas seguintes for the rule's type, by type id; none without a board. */
export async function boardStepsOf(
  tx: Tx,
  createdTypeId: string,
  targetBoardId: string | null,
): Promise<string[]> {
  if (targetBoardId === null) return [];
  const chain = await chainRuleFor(tx, targetBoardId, createdTypeId);
  return (chain ?? []).map((step) => step.typeId);
}

/** The rows for these types in order: the first is the task the rule creates, the rest its steps. */
async function namedRows(tx: Tx, typeIds: string[]): Promise<BoardAutomationRow[]> {
  const names = await tx
    .select({ id: taskTypes.id, name: taskTypes.name })
    .from(taskTypes)
    .where(inArray(taskTypes.id, typeIds));
  const nameOf = new Map(names.map((type) => [type.id.toUpperCase(), type.name]));
  return typeIds.map((typeId, index) => ({
    typeId,
    typeName: nameOf.get(typeId.toUpperCase()) ?? '',
    role: index === 0 ? 'created' : 'followup',
  }));
}

/**
 * The steps after the rule's own task that were changed on this task (owner, 2026-12-10), in
 * order, by type id; null when the task keeps the target board's chain. The stored position 0 is
 * the rule's task (it marks the list as changed even when every step was removed); the rule's
 * type is never a step after it.
 */
export async function stepsChangedOnTask(
  db: Db | Tx,
  rule: { id: string; createdTypeId: string },
  taskId: string,
): Promise<string[] | null> {
  const stored = await db
    .select({ position: taskPlannedSteps.position, typeId: taskPlannedSteps.taskTypeId })
    .from(taskPlannedSteps)
    .where(and(eq(taskPlannedSteps.taskId, taskId), eq(taskPlannedSteps.automationId, rule.id)))
    .orderBy(asc(taskPlannedSteps.position));
  if (stored.length === 0) return null;
  return stored
    .filter((step) => step.position > 0)
    .map((step) => step.typeId)
    .filter((typeId) => typeId.toUpperCase() !== rule.createdTypeId.toUpperCase());
}

/**
 * The tasks the rule creates from this task, in order: its own task, then the steps changed on the
 * task or, when none were, the target board's chain for its type. A rule still being written in
 * Simular has no id, so no task has changed its steps.
 */
export async function plannedRowsOf(
  tx: Tx,
  rule: { id?: string; createdTypeId: string },
  taskId: string,
  targetBoardId: string | null,
): Promise<{ rows: BoardAutomationRow[]; isChangedOnTask: boolean }> {
  const changed =
    rule.id === undefined
      ? null
      : await stepsChangedOnTask(tx, { id: rule.id, createdTypeId: rule.createdTypeId }, taskId);
  const steps = changed ?? (await boardStepsOf(tx, rule.createdTypeId, targetBoardId));
  return {
    rows: await namedRows(tx, [rule.createdTypeId, ...steps]),
    isChangedOnTask: changed !== null,
  };
}
