// Runs one board rule "Criar em outro quadro" for the task that entered its column
// (docs/design/automations/cross-board-chain.md; owner answers 2026-12-03). The worker calls
// `boardAutomations.apply` after the move committed, as the person who last saved the rule;
// Simular calls `evaluateBoardRule`, which changes nothing.
//
// In one transaction: the rule and the task are read fresh, the loop limits checked, the target
// board resolved ("sprint atual" or a fixed board, or the board chosen on the task's Planejamento)
// and the saver's permission to create there checked again. Then the task is created through
// `tasks.create` (so every check, the target board's chain rule and the `task.created` event are
// the usual ones): the rule's type, the source's title, the project chosen in Planejamento or else
// the source's (its follow-ups copy it from there), the source's description with its inline images,
// the source's tags but archived ones (bug 2026-12-15: none came),
// linked by "Criada a partir de", its
// estimate and each chain step's duration taken from Planejamento. It is assigned to the person
// Planejamento picked for it, and each chain step keeps its own person for when its task is
// created; the rule's own "Responsáveis" is nobody, so a picked person always wins (owner,
// 2026-12-03). A step planned as Contínua is created as Contínua and is not missing hours; steps
// removed, added or moved on the source task make the new task's chain instead of the target
// board's (owner, 2026-12-10). Someone who may no longer be assigned on the target is left out. The run is logged once (`board_automation_runs`, unique
// per rule, event and task) and the people concerned are told.
import {
  activePeopleWhoSeeBoard,
  boardAutomationRuns,
  canSee,
  canSeeTask,
  events,
  notifications,
  taskFollowers,
  tasks,
  users,
  type Tx,
} from '@rr/db';
import {
  AppError,
  BOARD_AUTOMATION_CHAIN_LIMIT,
  newId,
  type BoardAutomationRow as PlannedRow,
  type BoardAutomationSkipReason,
  type BoardAutomationTargetBoard,
  type NotificationKind,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { plannedRowsOf, targetForTask } from './board-automation-target.js';
import { holdChainRules } from './board-lock.js';
import { mayCreateOn, readBoardAutomation, type BoardAutomationRow } from './board-automations.js';
import { defineCommand, type CommandContext, type Emit } from './bus.js';
import { withoutUnopenableImages } from './description-images.js';
import { isLostRace } from './lost-race.js';
import { runNestedCommandForResult } from './nested-command.js';
import { plannedStepsOf, stepOf } from './planned-estimates.js';
import { chosenProjectId } from './planned-projects.js';
import { plannedTitleOf } from './planned-titles.js';
import { chainItemOfEvent, insertChainItems } from './chain.js';
import { copyTagsToNewTask } from './tags.js';
import { createTaskByRule, type TaskRow } from './tasks.js';

/** A row of the rule with the hours, Contínua and person Planejamento has for it (null: none). */
export type EstimatedRow = PlannedRow & {
  estimateMinutes: number | null;
  isOngoing: boolean;
  plannedAssigneeId: string | null;
};

/** A row still waiting for its hours: none planned, and not Contínua. */
export function isMissingHours(row: EstimatedRow): boolean {
  return row.estimateMinutes === null && !row.isOngoing;
}

/** What the rule comes to for one task, before anything is written. */
export type BoardRuleEvaluation =
  | { kind: 'task_gone' }
  | { kind: 'conditions_unmet'; task: TaskRow }
  | {
      kind: 'skip';
      task: TaskRow;
      reason: BoardAutomationSkipReason;
      target: BoardAutomationTargetBoard | null;
      rows: EstimatedRow[];
    }
  | {
      kind: 'create';
      task: TaskRow;
      target: BoardAutomationTargetBoard;
      rows: EstimatedRow[];
      /** The steps were changed on the task: they, not the target board's chain, are the chain. */
      isChangedOnTask: boolean;
    };

/**
 * The rule's fields evaluation needs. A rule being written in Simular has no id yet; with an id, a
 * board chosen on the task's Planejamento stands in for the rule's target.
 */
export type RuleToEvaluate = { id?: string } & Pick<
  BoardAutomationRow,
  | 'boardId'
  | 'taskTypeId'
  | 'targetMode'
  | 'targetNameStem'
  | 'targetBoardId'
  | 'createdTypeId'
  | 'missingEstimatePolicy'
>;

/**
 * Whether the task is one the rule acts on: on the rule's board, of its type when it has one, with
 * its Tarefas encadeadas on. Switched off on the task, the rule creates nothing from it: the task
 * it would create is the first step of the task's chain (owner, 2026-12-10; chain-switch.ts).
 */
function conditionsMatch(rule: RuleToEvaluate, task: TaskRow): boolean {
  if (!task.isChainEnabled) return false;
  if (task.boardId.toUpperCase() !== rule.boardId.toUpperCase()) return false;
  if (rule.taskTypeId === null) return true;
  return task.typeId !== null && task.typeId.toUpperCase() === rule.taskTypeId.toUpperCase();
}

/**
 * What the rule would do for `taskId` now, as the actor (the rule's saver): the task it would
 * create and where, or why it would create nothing. Reads only.
 */
export async function evaluateBoardRule(
  tx: Tx,
  ctx: CommandContext,
  rule: RuleToEvaluate,
  taskId: string,
): Promise<BoardRuleEvaluation> {
  const [task] = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, ctx.actor.companyId)));
  if (!task) return { kind: 'task_gone' };
  if (!conditionsMatch(rule, task)) return { kind: 'conditions_unmet', task };

  const { target } = await targetForTask(tx, ctx.actor.companyId, rule, task.id, ctx.now);
  // The steps shown here are the ones the new task gets: no save of the target's rules in between.
  if (target !== null) await holdChainRules(tx, target.id);
  const steps = await plannedStepsOf(tx, task.id);
  const planned = await plannedRowsOf(tx, rule, task.id, target?.id ?? null);
  const rows = planned.rows.map((row) => {
    const step = stepOf(steps, row.typeId);
    return {
      ...row,
      estimateMinutes: step.estimateMinutes,
      isOngoing: step.isOngoing,
      plannedAssigneeId: step.plannedAssignee?.id ?? null,
    };
  });
  const skip = (reason: BoardAutomationSkipReason) =>
    ({ kind: 'skip', task, reason, target, rows }) as const;

  if (!(await canSeeTask(tx, ctx.actor, task.id))) return skip('not_visible');
  if (target === null) return skip('no_target_board');
  if (!(await mayCreateOn(tx, ctx.actor, target.id))) return skip('not_allowed');
  const isMissing = rows.some(isMissingHours);
  if (isMissing && rule.missingEstimatePolicy === 'skip_and_warn') return skip('missing_estimate');
  return { kind: 'create', task, target, rows, isChangedOnTask: planned.isChangedOnTask };
}

/**
 * The automations whose runs led to `eventId`: its own rule, the rule whose run caused the event
 * that rule reacted to, and so on (cross-board-chain.md §6). Stops at the first event no rule
 * wrote, or one past the chain limit.
 */
export async function automationsBehind(tx: Tx, eventId: string): Promise<string[]> {
  const chain: string[] = [];
  let nextId: string | null = eventId;
  while (nextId !== null && chain.length <= BOARD_AUTOMATION_CHAIN_LIMIT) {
    const [event] = await tx
      .select({ automationId: events.automationId, causationId: events.causationId })
      .from(events)
      .where(eq(events.id, nextId));
    if (!event || event.automationId === null) break;
    chain.push(event.automationId);
    nextId = event.causationId;
  }
  return chain;
}

/**
 * Whether a rule must not run for this event: the event came from the rule itself, directly or
 * through other rules, or from a chain of rules already as long as allowed.
 */
export function isStoppedByLoopLimits(ruleId: string, behind: readonly string[]): boolean {
  if (behind.length >= BOARD_AUTOMATION_CHAIN_LIMIT) return true;
  return behind.some((automationId) => automationId.toUpperCase() === ruleId.toUpperCase());
}

/** Why `tasks.create` refused, in the run log's words; a lost race is rethrown. */
function skipReasonOf(error: unknown): BoardAutomationSkipReason {
  if (isLostRace(error)) throw error;
  if (!(error instanceof AppError)) throw error;
  if (error.code === 'not_found') return 'not_visible';
  const refusals = ['forbidden', 'board_locked', 'team_locked', 'blocked'];
  if (refusals.includes(error.code)) {
    return 'not_allowed';
  }
  return 'failed';
}

/**
 * Each row's planned person, kept only when they may be assigned on the target board now (the
 * assignee pickers' list there): planning may have picked someone who has left that board since.
 * Those left out are returned too, so the new task's Registro can say so.
 */
async function assignableOnTarget(
  tx: Tx,
  companyId: string,
  targetId: string,
  rows: EstimatedRow[],
): Promise<{ rows: EstimatedRow[]; leftOut: EstimatedRow[] }> {
  const seeing = new Set(
    (await activePeopleWhoSeeBoard(tx, companyId, targetId)).map((id) => id.toUpperCase()),
  );
  const isLeftOut = (row: EstimatedRow) =>
    row.plannedAssigneeId !== null && !seeing.has(row.plannedAssigneeId.toUpperCase());
  return {
    rows: rows.map((row) => (isLeftOut(row) ? { ...row, plannedAssigneeId: null } : row)),
    leftOut: rows.filter(isLeftOut),
  };
}

/**
 * Creates the task on the target board, with the planned hours and people; returns it, or why it
 * could not.
 */
async function createOnTarget(
  tx: Tx,
  ctx: CommandContext,
  rule: BoardAutomationRow,
  evaluation: Extract<BoardRuleEvaluation, { kind: 'create' }>,
  emit: Emit,
): Promise<{ task: TaskRow } | { reason: BoardAutomationSkipReason }> {
  const { rows, leftOut } = await assignableOnTarget(
    tx,
    ctx.actor.companyId,
    evaluation.target.id,
    evaluation.rows,
  );
  const [createdRow, ...chain] = rows;
  // The project chosen on the source task's Planejamento; without one the new task carries on the
  // source task's work, in its project. The rule acts as its saver, who must see that project too:
  // one they do not see is somewhere they may not create, as a board they may not use is (and
  // `tasks.create` would otherwise answer not_found, read as "does not see the task").
  const chosenProject = await chosenProjectId(tx, evaluation.task.id, rule.id);
  if (chosenProject !== null && !(await canSee('project', tx, ctx.actor, chosenProject))) {
    return { reason: 'not_allowed' };
  }
  // The title planned on the source task, else the source's own ("[ESPECIFICAR] …" may become
  // the sprint task's title without its prefix).
  const plannedTitle = await plannedTitleOf(tx, evaluation.task.id, rule.id);
  // The work to do is written on the source (bug 2026-12-10: the rule used to leave it out).
  // `tasks.create` gives each inline image the new task's own copy of the file, so people who see
  // only the target board can open it; an image whose file was deleted since is left out rather
  // than stopping the run.
  const description = await withoutUnopenableImages(tx, ctx.actor, evaluation.task.description);
  try {
    const created = await runNestedCommandForResult(tx, ctx, createTaskByRule, {
      boardId: evaluation.target.id,
      title: plannedTitle ?? evaluation.task.title,
      description,
      // A source saved without a project and with no project chosen makes a task without one,
      // rather than none at all (docs/features.md "Projeto obrigatório").
      projectId: chosenProject ?? evaluation.task.projectId,
      typeId: rule.createdTypeId,
      createdFromNumber: evaluation.task.number,
      // Steps changed on the source task are the chain (added below), not the board's.
      applyChainRule: !evaluation.isChangedOnTask,
      estimateMinutes: createdRow?.estimateMinutes ?? null,
      isOngoing: createdRow?.isOngoing ?? false,
      assigneeIds: createdRow?.plannedAssigneeId ? [createdRow.plannedAssigneeId] : [],
      ...(evaluation.isChangedOnTask ? {} : { followupDetails: chain.map(stepDetails) }),
    });
    created.events.forEach(emit);
    let task = created.result;
    // Its chain's tasks copy them from it in turn (followups.ts).
    await copyTagsToNewTask(tx, emit, evaluation.task.id, task.id, ctx.now);
    if (evaluation.isChangedOnTask) {
      const items = await insertChainItems(tx, task, chain.map(chainStep), ctx.now);
      // Steps of its own, so a rule its board gets or changes later leaves them alone.
      task = { ...task, followsBoardChainRule: false };
      await tx.update(tasks).set({ followsBoardChainRule: false }).where(eq(tasks.id, task.id));
      emit({
        type: 'task.chain_set',
        entityType: 'task',
        entityId: task.id,
        payload: { before: [], after: items.map(chainItemOfEvent) },
      });
    }
    // Creating never fails over a planned person; the new task's Registro says who was left out.
    for (const row of leftOut) {
      emit({
        type: 'task.planned_assignee_skipped',
        entityType: 'task',
        entityId: task.id,
        payload: { taskTypeId: row.typeId, userId: row.plannedAssigneeId! },
      });
    }
    return { task };
  } catch (error) {
    return { reason: skipReasonOf(error) };
  }
}

/**
 * A step's planned details for `tasks.create`: its duration is Planejamento's hours for its type,
 * overriding the board's default for this task only; a step without hours has none ("sem
 * estimativa do planejamento"); a Contínua one is created as Contínua. Its person waits on the step
 * until its task is created (followups.ts).
 */
function stepDetails(row: EstimatedRow) {
  return {
    typeId: row.typeId,
    maxDurationMinutes: row.estimateMinutes,
    ...(row.isOngoing ? { isOngoing: true } : {}),
    ...(row.plannedAssigneeId === null ? {} : { plannedAssigneeId: row.plannedAssigneeId }),
  };
}

/** A step changed on the source task, as the new task's chain holds it. */
function chainStep(row: EstimatedRow) {
  return {
    typeId: row.typeId,
    maxDurationMinutes: row.isOngoing ? null : row.estimateMinutes,
    isOngoing: row.isOngoing,
    plannedAssigneeId: row.plannedAssigneeId,
  };
}

type Notice = { userId: string; kind: NotificationKind; taskId: string };

/**
 * Writes the notices of one run, each person told once per kind. They carry the run's id as their
 * event: two rules acting on one move each tell their own story (the run names the trigger).
 */
async function tell(
  tx: Tx,
  ctx: CommandContext,
  runId: string,
  automationId: string,
  notices: Notice[],
  emit: Emit,
) {
  const seen = new Set<string>();
  for (const notice of notices) {
    const key = `${notice.userId.toUpperCase()} ${notice.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const id = newId();
    const data = { automationId };
    const written = await tx
      .insert(notifications)
      .values({
        id,
        companyId: ctx.actor.companyId,
        userId: notice.userId,
        kind: notice.kind,
        taskId: notice.taskId,
        actorId: null,
        eventId: runId,
        data,
        createdAt: ctx.now,
        readAt: null,
      })
      .onConflictDoNothing()
      .returning({ id: notifications.id });
    if (written.length === 0) continue;
    emit({
      type: 'notification.created',
      entityType: 'notification',
      entityId: id,
      payload: {
        after: {
          userId: notice.userId,
          kind: notice.kind,
          taskId: notice.taskId,
          actorId: null,
          sourceEventId: runId,
          data,
        },
      },
    });
  }
}

/** The task's followers who are still active people. */
async function followersOf(tx: Tx, taskId: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: taskFollowers.userId })
    .from(taskFollowers)
    .innerJoin(users, eq(users.id, taskFollowers.userId))
    .where(and(eq(taskFollowers.taskId, taskId), eq(users.isActive, true)));
  return rows.map((row) => row.userId);
}

/** Who is told what about a run (cross-board-chain.md §2–§4). */
async function noticesOf(
  tx: Tx,
  rule: BoardAutomationRow,
  sourceTaskId: string,
  deliverer: string | null,
  outcome: { createdTaskId: string | null; reason: BoardAutomationSkipReason | null },
): Promise<Notice[]> {
  const notices: Notice[] = [];
  const toDeliverer = (kind: NotificationKind, taskId: string) => {
    if (deliverer !== null) notices.push({ userId: deliverer, kind, taskId });
  };
  if (outcome.createdTaskId !== null) {
    toDeliverer('board_automation_created', outcome.createdTaskId);
  }
  if (outcome.reason === 'missing_estimate') {
    // Created without some hours: the new task is where to complete them. Not created: the source.
    const taskId = outcome.createdTaskId ?? sourceTaskId;
    toDeliverer('board_automation_missing_estimate', taskId);
    for (const follower of await followersOf(tx, sourceTaskId)) {
      notices.push({ userId: follower, kind: 'board_automation_missing_estimate', taskId });
    }
  } else if (outcome.reason === 'no_target_board' || outcome.reason === 'not_allowed') {
    toDeliverer('board_automation_not_created', sourceTaskId);
    notices.push({
      userId: rule.savedBy,
      kind: 'board_automation_not_created',
      taskId: sourceTaskId,
    });
  }
  return notices;
}

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);

/**
 * Runs the rule `automationId` for `taskId`, caused by `triggerEventId` (the task entering the
 * rule's column), as the actor, who must be the person who last saved the rule. Does nothing when
 * the run already happened, the rule is gone, off or saved since by someone else, or the task is
 * gone or no longer one the rule acts on. Otherwise logs the run (`board_automation.ran`) and
 * returns what it came to.
 *
 * `waitsForPerson` (the worker, for a person's own move): the person who moved the task is asked
 * first (owner, 2026-12-10; board-automation-offers.ts), so a run that would create does nothing
 * yet and logs nothing; one that would create nothing is logged and told as before. `confirmedBy`:
 * the person whose Criar runs it, named in the run's event.
 */
export const applyBoardAutomation = defineCommand({
  name: 'boardAutomations.apply',
  input: z.strictObject({
    automationId: ulid,
    taskId: ulid,
    triggerEventId: ulid,
    waitsForPerson: z.boolean().optional(),
    confirmedBy: ulid.optional(),
  }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
    if (await alreadyRan(tx, input)) return null;
    const rule = await readBoardAutomation(tx, actor.companyId, input.automationId);
    if (!rule || !rule.isEnabled || rule.savedBy.toUpperCase() !== actor.userId.toUpperCase()) {
      return null;
    }
    const [trigger] = await tx
      .select({ actorType: events.actorType, actorId: events.actorId })
      .from(events)
      .where(and(eq(events.id, input.triggerEventId), eq(events.companyId, actor.companyId)));
    if (!trigger) return null;

    const evaluation = await evaluateBoardRule(tx, ctx, rule, input.taskId);
    if (evaluation.kind === 'task_gone' || evaluation.kind === 'conditions_unmet') return null;
    if (input.waitsForPerson === true && evaluation.kind === 'create') return null;

    let createdTaskId: string | null = null;
    let reason: BoardAutomationSkipReason | null = null;
    const missing = evaluation.rows.filter(isMissingHours);
    if (isStoppedByLoopLimits(rule.id, await automationsBehind(tx, input.triggerEventId))) {
      reason = 'loop_stopped';
    } else if (evaluation.kind === 'skip') {
      reason = evaluation.reason;
    } else {
      const created = await createOnTarget(tx, ctx, rule, evaluation, io.emit);
      if ('reason' in created) reason = created.reason;
      else {
        createdTaskId = created.task.id;
        if (missing.length > 0) reason = 'missing_estimate';
      }
    }

    const runId = newId();
    const targetBoardId = evaluation.target?.id ?? null;
    await tx.insert(boardAutomationRuns).values({
      id: runId,
      companyId: actor.companyId,
      automationId: rule.id,
      taskId: input.taskId,
      triggerEventId: input.triggerEventId,
      outcome: createdTaskId === null ? 'skipped' : 'created',
      skipReason: reason,
      createdTaskId,
      targetBoardId,
      missingEstimateCount: missing.length,
      ranAt: ctx.now,
    });
    io.emit({
      type: 'board_automation.ran',
      entityType: 'board_automation',
      entityId: rule.id,
      payload: {
        taskId: input.taskId,
        triggerEventId: input.triggerEventId,
        outcome: createdTaskId === null ? 'skipped' : 'created',
        skipReason: reason,
        createdTaskId,
        targetBoardId,
        missingTypeIds: missing.map((row) => row.typeId),
        ...(input.confirmedBy === undefined ? {} : { confirmedBy: input.confirmedBy }),
      },
    });
    const deliverer = trigger.actorType === 'user' ? trigger.actorId : null;
    const notices = await noticesOf(tx, rule, input.taskId, deliverer, { createdTaskId, reason });
    await tell(tx, ctx, runId, rule.id, notices, io.emit);
    return { createdTaskId, reason };
  },
});

async function alreadyRan(
  tx: Tx,
  input: { automationId: string; taskId: string; triggerEventId: string },
): Promise<boolean> {
  const [run] = await tx
    .select({ id: boardAutomationRuns.id })
    .from(boardAutomationRuns)
    .where(
      and(
        eq(boardAutomationRuns.automationId, input.automationId),
        eq(boardAutomationRuns.triggerEventId, input.triggerEventId),
        eq(boardAutomationRuns.taskId, input.taskId),
      ),
    );
  return run !== undefined;
}
