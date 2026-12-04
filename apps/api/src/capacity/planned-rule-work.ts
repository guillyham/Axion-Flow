// Planejamento hours that will land on a sprint (owner, 2026-12-03): the hours agreed on a task
// of another board for the tasks a board rule "Criar em outro quadro" will create on this sprint
// (docs/design/automations/cross-board-chain.md). Until the rule creates them, the sprint balance
// counts them as planned, or, when someone was picked to do the step, as that person's work
// (person-load.ts). Once created, the task and its follow-ups count as the board's own work
// instead, so nothing counts twice.
//
// The rule's target is resolved as the rule itself resolves it today (board-automation-target.ts),
// and a board chosen in the task's Planejamento stands in for it. Only tasks the viewer sees count,
// so nothing about a hidden board shows through the totals (as in person-load.ts).
import {
  boardAutomationRuns,
  boardAutomations,
  boardStages,
  taskPlannedEstimates,
  taskPlannedTargets,
  tasks,
  visibleTasks,
  type Tx,
} from '@rr/db';
import type { Actor } from '@rr/shared';
import { and, eq, isNotNull, notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { resolveTargetBoard, rowsOf } from '../commands/board-automation-target.js';

/** A step a rule will create, with hours agreed: where it goes, and who was picked to do it. */
export type PlannedRuleStep = {
  typeId: string;
  typeName: string;
  minutes: number;
  /** Who was picked to do it; null while nobody was. */
  plannedAssigneeId: string | null;
  targetBoardId: string;
  /** The task whose Planejamento holds the step. */
  sourceNumber: number;
};

export type PlannedRuleWork = Pick<PlannedRuleStep, 'typeId' | 'minutes' | 'plannedAssigneeId'>;

/** The task a run created; a deleted one no longer counts, so its hours are planned again. */
const createdTasks = alias(tasks, 'created_tasks');

/** The Planejamento hours, one entry per source task and type, that rules will create here. */
export async function plannedRuleWork(
  tx: Tx,
  viewer: Actor,
  sprint: { id: string; companyId: string },
  now: Date,
): Promise<PlannedRuleWork[]> {
  const steps = await plannedRuleSteps(tx, viewer, sprint.companyId, now);
  return steps
    .filter((step) => step.targetBoardId === sprint.id)
    .map(({ typeId, minutes, plannedAssigneeId }) => ({ typeId, minutes, plannedAssigneeId }));
}

/**
 * Every step the company's enabled rules will create from tasks the viewer sees, wherever it goes.
 * A step with a person but no hours yet plans no time, so it is left out.
 */
export async function plannedRuleSteps(
  tx: Tx,
  viewer: Actor,
  companyId: string,
  now: Date,
): Promise<PlannedRuleStep[]> {
  const rules = await tx
    .select()
    .from(boardAutomations)
    .where(and(eq(boardAutomations.companyId, companyId), eq(boardAutomations.isEnabled, true)));
  const steps: PlannedRuleStep[] = [];
  for (const rule of rules) {
    const ruleTarget = await resolveTargetBoard(tx, companyId, rule, now);
    const namesByTarget = new Map<string, Map<string, string>>();
    for (const source of await sourcesOf(tx, viewer, rule)) {
      const targetBoardId = source.chosenBoardId ?? ruleTarget?.id ?? null;
      if (targetBoardId === null || source.minutes === null) continue;
      const names = await typeNamesOn(tx, rule.createdTypeId, targetBoardId, namesByTarget);
      const typeName = names.get(source.typeId.toUpperCase());
      if (typeName === undefined) continue;
      steps.push({
        typeId: source.typeId,
        typeName,
        minutes: source.minutes,
        plannedAssigneeId: source.plannedAssigneeId,
        targetBoardId,
        sourceNumber: source.sourceNumber,
      });
    }
  }
  return steps;
}

/** The types the rule creates on a board (its type and that board's chain for it), by id. */
async function typeNamesOn(
  tx: Tx,
  createdTypeId: string,
  targetBoardId: string,
  cache: Map<string, Map<string, string>>,
): Promise<Map<string, string>> {
  const cached = cache.get(targetBoardId);
  if (cached) return cached;
  const rows = await rowsOf(tx, createdTypeId, targetBoardId);
  const names = new Map(rows.map((row) => [row.typeId.toUpperCase(), row.typeName]));
  cache.set(targetBoardId, names);
  return names;
}

/**
 * The planned hours of the rule's board tasks it acts on and has not created anything from yet,
 * with the board each chose in Planejamento. Aborted tasks will not be delivered, so they plan
 * nothing.
 */
async function sourcesOf(tx: Tx, viewer: Actor, rule: typeof boardAutomations.$inferSelect) {
  return tx
    .select({
      typeId: taskPlannedEstimates.taskTypeId,
      minutes: taskPlannedEstimates.estimateMinutes,
      plannedAssigneeId: taskPlannedEstimates.plannedAssigneeId,
      chosenBoardId: taskPlannedTargets.targetBoardId,
      sourceNumber: tasks.number,
    })
    .from(taskPlannedEstimates)
    .innerJoin(tasks, eq(tasks.id, taskPlannedEstimates.taskId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(
      taskPlannedTargets,
      and(eq(taskPlannedTargets.taskId, tasks.id), eq(taskPlannedTargets.automationId, rule.id)),
    )
    .where(
      and(
        eq(tasks.boardId, rule.boardId),
        rule.taskTypeId === null ? undefined : eq(tasks.typeId, rule.taskTypeId),
        eq(boardStages.isAborted, false),
        visibleTasks(tx, viewer),
        notExists(
          tx
            .select({ id: boardAutomationRuns.id })
            .from(boardAutomationRuns)
            .innerJoin(createdTasks, eq(createdTasks.id, boardAutomationRuns.createdTaskId))
            .where(
              and(
                eq(boardAutomationRuns.automationId, rule.id),
                eq(boardAutomationRuns.taskId, taskPlannedEstimates.taskId),
                eq(boardAutomationRuns.outcome, 'created'),
                isNotNull(boardAutomationRuns.createdTaskId),
              ),
            ),
        ),
      ),
    );
}
