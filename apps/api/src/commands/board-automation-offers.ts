// A "Criar em outro quadro" rule asks the person who moved the task first (owner, 2026-12-10: "the
// prompt has to show up to the user that moves the task to the stage that procs the events";
// chosen: "ask before creating"). When a person's own move puts a task into a rule's column, the
// worker creates nothing for it (`waitsForPerson` in board-automation-apply.ts); the move's answer
// lists what each rule would create (`ruleOffersFor`), and Criar runs the rule
// (`createRuleTasks`). Until then, or after Agora não, the task's Tarefas encadeadas keep a Criar
// (`isAwaitingCreation` in planned-estimates.ts).
//
// Criar runs the rule exactly as the worker would have: as the person who last saved it, caused by
// the move, with the same checks, loop limits and run log; the run's event says who said Criar.
// A rule that would create nothing (no board today, the saver may not create there, hours missing
// under "não criar") is never offered: the worker logs why and tells who moved it, as before.
// Moves a rule made (a chain of rules) and tasks created in the column still run by themselves.
import { boardAutomations, canSeeTask, tasks, type Db } from '@rr/db';
import {
  AppError,
  type Actor,
  type RuleTasksCreateResponse,
  type RuleTasksOfferResponse,
} from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { applyBoardAutomation, evaluateBoardRule } from './board-automation-apply.js';
import { readBoardAutomation, type BoardAutomationRow } from './board-automations.js';
import { activeSaver, awaitingTrigger } from './board-automation-trigger.js';
import { executeCommand } from './bus.js';
import type { GuardRegistry } from './guards.js';
import { assertCanWriteTask } from './task-write-access.js';
import { visibleTaskByNumber, type TaskRow } from './tasks.js';
import { userActor } from './users.js';

/**
 * What the switched-on rules of the task's column would create from it now, for the person who
 * just moved it there: one offer per rule that waits for Criar and would create (as its saver
 * sees it). Reads only.
 */
export async function ruleOffersFor(
  db: Db,
  task: TaskRow,
  now: Date,
): Promise<RuleTasksOfferResponse[]> {
  const rules = await db
    .select()
    .from(boardAutomations)
    .where(
      and(
        eq(boardAutomations.companyId, task.companyId),
        eq(boardAutomations.triggerStageId, task.stageId),
        eq(boardAutomations.isEnabled, true),
      ),
    )
    .orderBy(asc(boardAutomations.createdAt), asc(boardAutomations.id));
  const offers: RuleTasksOfferResponse[] = [];
  for (const rule of rules) {
    const offer = await offerOf(db, rule, task, now);
    if (offer !== null) offers.push(offer);
  }
  return offers;
}

async function offerOf(
  db: Db,
  rule: BoardAutomationRow,
  task: TaskRow,
  now: Date,
): Promise<RuleTasksOfferResponse | null> {
  if ((await awaitingTrigger(db, rule, task)) === null) return null;
  const saver = await activeSaver(db, task.companyId, rule.savedBy);
  if (saver === null) return null;
  const evaluation = await db.transaction((tx) =>
    evaluateBoardRule(tx, { actor: userActor(saver), now }, rule, task.id),
  );
  if (evaluation.kind !== 'create') return null;
  const [created, ...steps] = evaluation.rows;
  return {
    taskNumber: task.number,
    automationId: rule.id,
    automationName: rule.name,
    targetBoardName: evaluation.target.name,
    createdTypeName: created?.typeName ?? '',
    followupTypeNames: steps.map((step) => step.typeName),
  };
}

/**
 * Criar: runs the rule for the task waiting on it, as the rule's saver, caused by the move that
 * put the task in its column. For whoever may write the task (a hidden task → `not_found`, a guest
 * or follower → `forbidden`). Nothing waiting (the rule ran already, the task left the column, the
 * rule is off or gone, its saver left) → `conflict` (409).
 */
export async function createRuleTasks(
  db: Db,
  context: { actor: Actor; now: Date; guards?: GuardRegistry },
  input: { number: number; automationId: string },
): Promise<RuleTasksCreateResponse> {
  const { actor, now } = context;
  const task = await visibleTaskByNumber(db, actor, input.number);
  await assertCanWriteTask(db, actor, task);
  const rule = await readBoardAutomation(db, actor.companyId, input.automationId);
  const triggerEventId =
    rule !== null && rule.isEnabled ? await awaitingTrigger(db, rule, task) : null;
  const saver = rule === null ? null : await activeSaver(db, actor.companyId, rule.savedBy);
  if (rule === null || triggerEventId === null || saver === null) throw nothingWaits();

  const { result } = await executeCommand(
    db,
    { actor: userActor(saver), now, causationId: triggerEventId, automationId: rule.id },
    applyBoardAutomation,
    {
      automationId: rule.id,
      taskId: task.id,
      triggerEventId,
      ...(actor.kind === 'user' && actor.userId !== null ? { confirmedBy: actor.userId } : {}),
    },
    context.guards,
  );
  if (result === null) throw nothingWaits();
  return {
    outcome: result.createdTaskId === null ? 'skipped' : 'created',
    createdTaskNumber: await numberSeenBy(db, actor, result.createdTaskId),
    skipReason: result.reason,
  };
}

function nothingWaits() {
  return new AppError('conflict', 409, undefined, 'No board rule waits for Criar on this task');
}

/** The created task's number, for whoever sees it. */
async function numberSeenBy(db: Db, actor: Actor, taskId: string | null): Promise<number | null> {
  if (taskId === null || !(await canSeeTask(db, actor, taskId))) return null;
  const [created] = await db
    .select({ number: tasks.number })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  return created?.number ?? null;
}
