// Tasks follow their board's Tarefas seguintes rule (owner, 2026-12-11: "same behavior" as Criar em
// outro quadro): a rule saved, changed or deleted reaches the tasks that exist already
// (chain-rule-updates.ts), and so does the rule a task meets by changing type or board. A task
// follows it until somebody changes its steps (`tasks.follows_board_chain_rule`); then they are its
// own.
//
// Only steps still to be created change, and only in the round being worked: a task created is a
// record, and so is the chain of a delivery that is over. What a person planned for a step stays
// (chain-rule-merge.ts). Chain items are locked as creating a follow-up locks them (followups.ts),
// so a step is either created first, and kept, or created under the new rule.
import { boardStages, tasks, type Db, type Tx } from '@rr/db';
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { Emit } from './bus.js';
import { latestRoundOf, writePendingSteps } from './chain-pending-steps.js';
import { chainRulesOfBoard, passingTo } from './chain-rule-history.js';
import {
  stepsUnderRule,
  type PendingStep,
  type RoundStep,
  type RuleForTask,
} from './chain-rule-merge.js';
import {
  chainItemOfEvent,
  servedEarlierDelivery,
  type ChainItemRow,
  type ChainStep,
} from './chain.js';
import type { TaskRow } from './tasks.js';

/** What following the rule needs to know of a main task. */
export type MainTask = Pick<
  TaskRow,
  'id' | 'companyId' | 'boardId' | 'stageId' | 'typeId' | 'mainTaskId' | 'followsBoardChainRule'
>;

/**
 * Makes the steps still to be created of a locked main task the ones `rule` gives. Emits
 * `task.chain_set` with the round before and after; nothing when they are already so, or when the
 * task does not follow its board's rule. `isRuleUpdate`: because the rule was saved, which the
 * Registro says. Returns whether anything changed.
 */
export async function followChainRule(
  tx: Tx,
  emit: Emit,
  main: MainTask,
  rule: RuleForTask,
  now: Date,
  { isRuleUpdate }: { isRuleUpdate: boolean },
): Promise<boolean> {
  if (main.mainTaskId !== null || !main.followsBoardChainRule) return false;
  const round = await latestRoundOf(tx, main.id);
  const wanted = stepsUnderRule(round.items, rule);
  if (isPending(round.items, wanted)) return false;
  if (!(await isRoundBeingWorked(tx, main, round.items))) return false;

  const created = round.items.filter((item) => item.createdTaskId !== null);
  const pending = round.items.filter((item) => item.createdTaskId === null);
  const firstPosition = Math.max(-1, ...created.map((item) => item.position)) + 1;
  const after = await writePendingSteps(tx, main, round.number, pending, wanted, {
    firstPosition,
    now,
  });
  emit({
    type: 'task.chain_set',
    entityType: 'task',
    entityId: main.id,
    payload: {
      before: round.items.map(chainItemOfEvent),
      after: [...created, ...after].map(chainItemOfEvent),
      ...(isRuleUpdate ? { isRuleUpdate: true } : {}),
    },
  });
  return true;
}

/** Whether the round's steps still to be created already are these, in this order. */
export function isPending(round: readonly RoundStep[], wanted: readonly PendingStep[]): boolean {
  const pending = round.filter((item) => item.createdTaskId === null);
  if (pending.length !== wanted.length) return false;
  return pending.every((item, index) => {
    const step = wanted[index]!;
    return (
      item.typeId === step.typeId &&
      item.maxDurationMinutes === step.maxDurationMinutes &&
      item.isOngoing === step.isOngoing
    );
  });
}

/**
 * Whether the round still has steps to come: one of its tasks is open, or the main task is open and
 * the round is for its coming delivery. A finished task whose chain nobody is working stays as it
 * was, and so does the round of a delivery before a reopen: the next delivery starts another, with
 * the rule as it is then (`roundStepsUnderRule`).
 */
async function isRoundBeingWorked(
  tx: Tx,
  main: MainTask,
  round: readonly ChainItemRow[],
): Promise<boolean> {
  const createdIds = round.flatMap((item) => item.createdTaskId ?? []);
  const openIds = await openTasksAmong(tx, [main.id, ...createdIds]);
  if (createdIds.some((id) => openIds.has(id))) return true;
  if (!openIds.has(main.id)) return false;
  return !(await isOfEarlierDelivery(tx, main.id, round));
}

/** Whether the round's first step was created for a delivery the task was reopened from since. */
export async function isOfEarlierDelivery(
  tx: Db | Tx,
  mainId: string,
  round: readonly Pick<RoundStep, 'createdTaskId'>[],
): Promise<boolean> {
  const firstTaskId = round[0]?.createdTaskId ?? null;
  return firstTaskId !== null && (await servedEarlierDelivery(tx, mainId, firstTaskId));
}

async function openTasksAmong(tx: Tx, taskIds: string[]): Promise<Set<string>> {
  const rows = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(and(inArray(tasks.id, taskIds), ne(boardStages.timeBehaviour, 'done')));
  return new Set(rows.map((row) => row.id));
}

/**
 * After a main task's type changed: its chain follows the rule for the new type; without one, the
 * old rule's steps leave it. A board with no rule for either leaves the chain as it is.
 */
export async function followRuleOfNewType(
  tx: Tx,
  emit: Emit,
  main: MainTask,
  previousTypeId: string | null,
  now: Date,
): Promise<void> {
  const rules = await chainRulesOfBoard(tx, main.boardId);
  const next = main.typeId === null ? undefined : rules.get(main.typeId);
  const previous = previousTypeId === null ? undefined : rules.get(previousTypeId);
  if (!next && !previous) return;
  await followChainRule(tx, emit, main, passingTo(next, previous), now, { isRuleUpdate: false });
}

/**
 * After a main task moved to another board: its chain follows that board's rule for its type. A
 * board without one leaves the chain as it is, so work moved to a board that has no rules keeps
 * its next steps.
 */
export async function followRuleOfNewBoard(
  tx: Tx,
  emit: Emit,
  main: MainTask,
  previousBoardId: string,
  now: Date,
): Promise<void> {
  if (main.typeId === null || main.mainTaskId !== null || !main.followsBoardChainRule) return;
  const next = (await chainRulesOfBoard(tx, main.boardId)).get(main.typeId);
  if (!next || next.steps.length === 0) return;
  const previous = (await chainRulesOfBoard(tx, previousBoardId)).get(main.typeId);
  await followChainRule(tx, emit, main, passingTo(next, previous), now, { isRuleUpdate: false });
}

/**
 * When a finished main task is reopened: a rule saved while it was finished did not reach it, so
 * its chain follows the rule now. A chain already begun is that delivery's: the next one starts
 * another round (`roundStepsUnderRule`).
 */
export async function followRuleOfReopened(
  tx: Tx,
  emit: Emit,
  main: MainTask,
  now: Date,
): Promise<void> {
  if (main.typeId === null || main.mainTaskId !== null || !main.followsBoardChainRule) return;
  const [first] = (await latestRoundOf(tx, main.id)).items;
  if (first && first.createdTaskId !== null) return;
  const rule = (await chainRulesOfBoard(tx, main.boardId)).get(main.typeId);
  if (rule) await followChainRule(tx, emit, main, rule, now, { isRuleUpdate: false });
}

/**
 * The steps of a main task's next round (chain.ts, `startRoundIfDue`): those of the round before
 * it, as the board's rule has them now when the task follows it.
 */
export async function roundStepsUnderRule(
  tx: Tx,
  main: MainTask,
  steps: ChainStep[],
): Promise<ChainStep[]> {
  if (!main.followsBoardChainRule || main.typeId === null) return steps;
  const rule = (await chainRulesOfBoard(tx, main.boardId)).get(main.typeId);
  if (!rule) return steps;
  const titleOf = new Map(steps.map((step) => [step.typeId, step.plannedTitle ?? null]));
  const round = steps.map((step) => ({
    typeId: step.typeId,
    maxDurationMinutes: step.maxDurationMinutes,
    plannedTitle: step.plannedTitle ?? null,
    plannedAssigneeId: null,
    isOngoing: step.isOngoing ?? false,
    createdTaskId: null,
  }));
  return stepsUnderRule(round, rule).map((step) => ({
    ...step,
    plannedTitle: titleOf.get(step.typeId) ?? null,
  }));
}
