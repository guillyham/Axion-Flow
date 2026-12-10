// Planejamento (docs/design/automations/cross-board-chain.md §1): what planning poker agreed for
// the tasks a board rule will create from this one, one row per type: its hours and, since the
// owner's combined design (2026-12-03), the person who will do it. The rows show only on tasks a
// rule could act on (its board, its type), and they come from the rule and the target board's
// chain, never free text (owner answer 5, 2026-12-03). Whoever may edit the task may fill them in,
// the same as Estimativa; every change goes to the Registro. Once the rule has created its task,
// that rule's hours and people are a record, like where it went (owner, 2026-12-03). The person
// command is in planned-assignees.ts; both write the same step row through `saveStep`. Each group
// also carries the board and project chosen on the task (planned-targets.ts, planned-projects.ts).
import {
  activePeopleWhoSeeBoard,
  boardAutomationRuns,
  boardAutomations,
  boards,
  canSeeTask,
  projects,
  taskPlannedEstimates,
  taskPlannedProjects,
  tasks,
  users,
  type Tx,
} from '@rr/db';
import {
  AppError,
  idInput,
  plannedEstimateFields,
  type Actor,
  type TaskPlanningResponse,
} from '@rr/shared';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { plannedRowsOf, targetForTask } from './board-automation-target.js';
import { awaitingTrigger } from './board-automation-trigger.js';
import { defineCommand } from './bus.js';
import { assignableAmong } from './permissions.js';
import { tasksOfCreatedSteps } from './planned-step-tasks.js';
import { plannedTitleOf } from './planned-titles.js';
import { assertCanWriteTask } from './task-write-access.js';
import { lockVisibleTask, numberInput, visibleTaskByNumber, type TaskRow } from './tasks.js';

/** The switched-on rules of the task's board that act on its type, oldest first. */
export async function rulesApplyingTo(tx: Tx, task: Pick<TaskRow, 'boardId' | 'typeId'>) {
  return tx
    .select()
    .from(boardAutomations)
    .where(
      and(
        eq(boardAutomations.boardId, task.boardId),
        eq(boardAutomations.isEnabled, true),
        task.typeId === null
          ? isNull(boardAutomations.taskTypeId)
          : or(isNull(boardAutomations.taskTypeId), eq(boardAutomations.taskTypeId, task.typeId)),
      ),
    )
    .orderBy(asc(boardAutomations.createdAt), asc(boardAutomations.id));
}

/**
 * What planning agreed for one type: its hours and its person, each null when not given, and
 * whether it is Contínua (no hours; owner, 2026-12-10).
 */
export type PlannedStep = {
  estimateMinutes: number | null;
  isOngoing: boolean;
  plannedAssignee: { id: string; name: string } | null;
};

/** The person a step row names; a second join of users, next to the one for `set_by`. */
const plannedPeople = alias(users, 'planned_people');

/** The task's planned steps by type id (upper case). */
export async function plannedStepsOf(tx: Tx, taskId: string): Promise<Map<string, PlannedStep>> {
  const rows = await tx
    .select({
      typeId: taskPlannedEstimates.taskTypeId,
      minutes: taskPlannedEstimates.estimateMinutes,
      isOngoing: taskPlannedEstimates.isOngoing,
      personId: plannedPeople.id,
      personName: plannedPeople.name,
    })
    .from(taskPlannedEstimates)
    .leftJoin(plannedPeople, eq(plannedPeople.id, taskPlannedEstimates.plannedAssigneeId))
    .where(eq(taskPlannedEstimates.taskId, taskId));
  return new Map(
    rows.map((row) => [
      row.typeId.toUpperCase(),
      {
        estimateMinutes: row.minutes,
        isOngoing: row.isOngoing,
        plannedAssignee:
          row.personId === null ? null : { id: row.personId, name: row.personName ?? '' },
      },
    ]),
  );
}

/** The step a type has, or nothing planned. */
export function stepOf(steps: Map<string, PlannedStep>, typeId: string): PlannedStep {
  const nothingPlanned = { estimateMinutes: null, isOngoing: false, plannedAssignee: null };
  return steps.get(typeId.toUpperCase()) ?? nothingPlanned;
}

/**
 * Who may be picked for a step that goes to `boardId`: the people the assignee pickers offer
 * there (`activePeopleWhoSeeBoard`, never a bot), with their names. None without a board.
 */
export async function assignablePeopleOn(tx: Tx, companyId: string, boardId: string | null) {
  if (boardId === null) return [];
  const ids = await activePeopleWhoSeeBoard(tx, companyId, boardId);
  if (ids.length === 0) return [];
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids))
    .orderBy(asc(users.name), asc(users.id));
}

/**
 * The task the rule's latest run created from `taskId`, while it still exists: where it went, and
 * the project it is in.
 */
export async function latestCreatedTask(tx: Tx, automationId: string, taskId: string) {
  const [run] = await tx
    .select({
      id: tasks.id,
      number: tasks.number,
      boardName: boards.name,
      projectName: projects.name,
    })
    .from(boardAutomationRuns)
    .innerJoin(tasks, eq(tasks.id, boardAutomationRuns.createdTaskId))
    .leftJoin(boards, eq(boards.id, boardAutomationRuns.targetBoardId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(boardAutomationRuns.automationId, automationId),
        eq(boardAutomationRuns.taskId, taskId),
        eq(boardAutomationRuns.outcome, 'created'),
      ),
    )
    .orderBy(desc(boardAutomationRuns.ranAt))
    .limit(1);
  return run ?? null;
}

/**
 * The task the rule already created from `taskId` (its latest run that created one) and the board
 * it went to, or null while it has created none. A created task deleted since does not count, so
 * the choice opens again for the next delivery. The number only for whoever sees that task.
 */
export async function taskCreatedByRule(
  tx: Tx,
  actor: Actor,
  automationId: string,
  taskId: string,
): Promise<{ number: number | null; boardName: string | null } | null> {
  const created = await latestCreatedTask(tx, automationId, taskId);
  if (!created) return null;
  const isVisible = await canSeeTask(tx, actor, created.id);
  return { number: isVisible ? created.number : null, boardName: created.boardName };
}

/** The project chosen on the task for the rule's task, with its name; null for the task's own. */
async function chosenProjectOf(tx: Tx, taskId: string, automationId: string) {
  const [chosen] = await tx
    .select({ id: projects.id, name: projects.name })
    .from(taskPlannedProjects)
    .innerJoin(projects, eq(projects.id, taskPlannedProjects.projectId))
    .where(
      and(
        eq(taskPlannedProjects.taskId, taskId),
        eq(taskPlannedProjects.automationId, automationId),
      ),
    );
  return chosen ?? null;
}

/**
 * One group per rule that applies: where it goes today (the board chosen on the task, else the
 * rule's target), the project and title chosen for its task, the task it already created if any,
 * whom the actor may pick for it (Atribuir tarefas at its reach), and its rows, with their hours
 * and people (and whether the actor may take them off) and, once created, their tasks.
 */
async function planningGroups(tx: Tx, actor: Actor, task: TaskRow, now: Date) {
  const steps = await plannedStepsOf(tx, task.id);
  const plannedIds = [...steps.values()].flatMap((step) => step.plannedAssignee?.id ?? []);
  const removable = await assignableAmong(tx, actor, [...new Set(plannedIds)]);
  const groups: TaskPlanningResponse['groups'] = [];
  for (const rule of await rulesApplyingTo(tx, task)) {
    const { target, ruleTarget, chosenBoardId } = await targetForTask(
      tx,
      task.companyId,
      rule,
      task.id,
      now,
    );
    const { rows } = await plannedRowsOf(tx, rule, task.id, target?.id ?? null);
    const created = await latestCreatedTask(tx, rule.id, task.id);
    const stepTasks = created ? await tasksOfCreatedSteps(tx, actor, created.id) : new Map();
    const isCreatedVisible = created !== null && (await canSeeTask(tx, actor, created.id));
    const offered = await assignablePeopleOn(tx, task.companyId, target?.id ?? null);
    const offeredIds = offered.map((person) => person.id);
    const assignable = await assignableAmong(tx, actor, offeredIds);
    groups.push({
      automationId: rule.id,
      automationName: rule.name,
      targetMode: rule.targetMode,
      target,
      ruleTarget,
      chosenBoardId,
      chosenProject: await chosenProjectOf(tx, task.id, rule.id),
      chosenTitle: await plannedTitleOf(tx, task.id, rule.id),
      createdTask: created && {
        number: isCreatedVisible ? created.number : null,
        boardName: created.boardName,
        projectName: created.projectName,
      },
      assignablePeople: offered.filter((person) => assignable.has(person.id)),
      // A person moved it into the rule's column and the rule waits for their Criar (2026-12-10).
      isAwaitingCreation:
        created === null && task.isChainEnabled && (await awaitingTrigger(tx, rule, task)) !== null,
      rows: rows.map((row) => {
        const { plannedAssignee: person, ...step } = stepOf(steps, row.typeId);
        return {
          ...row,
          ...step,
          plannedAssignee: person && { ...person, canUnassign: removable.has(person.id) },
          task: stepTasks.get(row.typeId.toUpperCase()) ?? null,
        };
      }),
    });
  }
  return groups;
}

type PlanningGroup = Awaited<ReturnType<typeof planningGroups>>[number];

/**
 * The rule group and row that plan `taskTypeId` on the task, for a command about to change that
 * step; null when no rule that applies creates the type (anymore). A rule that creates the type and
 * has already created its task from this one makes the step a record: `planned_estimate_locked`
 * (409), since the created task's estimate and assignee came from it.
 */
export async function plannedRowFor(
  tx: Tx,
  actor: Actor,
  task: TaskRow,
  taskTypeId: string,
  now: Date,
): Promise<{ group: PlanningGroup; row: PlanningGroup['rows'][number] } | null> {
  const groups = await planningGroups(tx, actor, task, now);
  const isSameType = (row: { typeId: string }) =>
    row.typeId.toUpperCase() === taskTypeId.toUpperCase();
  const groupsWithType = groups.filter((group) => group.rows.some(isSameType));
  if (groupsWithType.some((group) => group.createdTask !== null)) {
    throw new AppError('planned_estimate_locked', 409, { taskTypeId });
  }
  const group = groupsWithType[0];
  const row = group?.rows.find(isSameType);
  return group && row ? { group, row } : null;
}

/**
 * Writes one step's row: its hours (or Contínua) and person as given, who changed it and when. A
 * step with none of them is deleted, so a row always plans something
 * (`task_planned_estimates_has_plan_check`).
 */
export async function saveStep(
  tx: Tx,
  task: TaskRow,
  typeId: string,
  step: { estimateMinutes: number | null; isOngoing: boolean; plannedAssigneeId: string | null },
  setBy: string,
  now: Date,
) {
  const ofThisStep = and(
    eq(taskPlannedEstimates.taskId, task.id),
    eq(taskPlannedEstimates.taskTypeId, typeId),
  );
  if (step.estimateMinutes === null && !step.isOngoing && step.plannedAssigneeId === null) {
    await tx.delete(taskPlannedEstimates).where(ofThisStep);
    return;
  }
  await tx
    .insert(taskPlannedEstimates)
    .values({
      companyId: task.companyId,
      taskId: task.id,
      taskTypeId: typeId,
      ...step,
      setBy,
      setAt: now,
    })
    .onConflictDoUpdate({
      target: [taskPlannedEstimates.taskId, taskPlannedEstimates.taskTypeId],
      set: { ...step, setBy, setAt: now },
    });
}

/** The row a step already has, if any. */
export async function savedStep(tx: Tx, taskId: string, taskTypeId: string) {
  const [existing] = await tx
    .select()
    .from(taskPlannedEstimates)
    .where(
      and(eq(taskPlannedEstimates.taskId, taskId), eq(taskPlannedEstimates.taskTypeId, taskTypeId)),
    );
  return existing ?? null;
}

/** The person writing Planejamento; only people do (a row records who agreed it). */
export function plannerOf(actor: Actor): string {
  const userId = actor.kind === 'user' ? actor.userId : null;
  if (userId === null) throw new AppError('forbidden', 403);
  return userId;
}

/** Whether the actor may write the task (and so change its Planejamento). */
async function mayWrite(tx: Tx, actor: Actor, task: TaskRow): Promise<boolean> {
  try {
    await assertCanWriteTask(tx, actor, task);
    return true;
  } catch (error) {
    if (error instanceof AppError && error.code === 'forbidden') return false;
    throw error;
  }
}

/**
 * The task whose Planejamento gave `task` its hours: the source of the run that created it or, for
 * a follow-up, the run that created its main task. Null when no board rule is behind it.
 */
async function plannedSourceOf(tx: Tx, actor: Actor, task: TaskRow) {
  const createdIds = task.mainTaskId === null ? [task.id] : [task.id, task.mainTaskId];
  const [run] = await tx
    .select({ sourceId: boardAutomationRuns.taskId, sourceNumber: tasks.number })
    .from(boardAutomationRuns)
    .innerJoin(tasks, eq(tasks.id, boardAutomationRuns.taskId))
    .where(inArray(boardAutomationRuns.createdTaskId, createdIds))
    .limit(1);
  if (!run) return null;
  const isVisible = await canSeeTask(tx, actor, run.sourceId);
  return { taskNumber: isVisible ? run.sourceNumber : null };
}

/**
 * The Planejamento section of the task numbered `number`, for whoever sees it: no groups when no
 * board rule applies (the panel hides the section). A hidden task → `not_found`.
 */
export async function readTaskPlanning(
  tx: Tx,
  actor: Actor,
  number: number,
  now: Date,
): Promise<TaskPlanningResponse> {
  const task = await visibleTaskByNumber(tx, actor, number);
  const groups = await planningGroups(tx, actor, task, now);
  const plannedFrom = await plannedSourceOf(tx, actor, task);
  if (groups.length === 0) return { groups, lastChange: null, canEdit: false, plannedFrom };
  const [latest] = await tx
    .select({
      at: taskPlannedEstimates.setAt,
      byId: users.id,
      byName: users.name,
    })
    .from(taskPlannedEstimates)
    .innerJoin(users, eq(users.id, taskPlannedEstimates.setBy))
    .where(eq(taskPlannedEstimates.taskId, task.id))
    .orderBy(desc(taskPlannedEstimates.setAt))
    .limit(1);
  return {
    groups,
    lastChange: latest
      ? { by: { id: latest.byId, name: latest.byName }, at: latest.at.toISOString() }
      : null,
    canEdit: await mayWrite(tx, actor, task),
    plannedFrom,
  };
}

/**
 * Sets, changes or clears (null) the planned hours for one type on a task, or makes it Contínua
 * (`isOngoing`, owner 2026-12-10: no hours, its task created as Contínua; hours end it, as on a
 * task). Input: `{ number, taskTypeId, estimateMinutes, isOngoing? }`; hours and Contínua together
 * → `validation` (400). For whoever may write the task (as for Estimativa); a hidden
 * task → `not_found`, a follower → `forbidden`. The type must be a row of a rule that applies to
 * the task (`invalid_planned_type`, 422), except to clear hours left from a rule changed since.
 * Allowed on a finished task: the hours are about the work still to come, and a rule set to "Não
 * criar e avisar" asks for them after delivery. Refused once a rule that creates this type has
 * created its task from this one (`planned_estimate_locked`, 409): its estimate came from them.
 * Clearing the hours keeps the step's person. Emits `task.planned_estimate_set`; nothing when the
 * hours are already those.
 */
export const setPlannedEstimate = defineCommand({
  name: 'tasks.setPlannedEstimate',
  input: plannedEstimateFields.extend({ number: numberInput, taskTypeId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    if (input.isOngoing === true && input.estimateMinutes !== null) {
      throw new AppError('validation', 400, undefined, 'A Contínua step has no hours');
    }
    const task = await lockVisibleTask(tx, actor, input.number);
    const existing = await savedStep(tx, task.id, input.taskTypeId);
    const before = existing?.estimateMinutes ?? null;
    const wasOngoing = existing?.isOngoing ?? false;
    const isOngoing = input.estimateMinutes !== null ? false : (input.isOngoing ?? wasOngoing);
    if (before === input.estimateMinutes && wasOngoing === isOngoing) return { changed: false };

    const planned = await plannedRowFor(tx, actor, task, input.taskTypeId, ctx.now);
    let typeId = existing?.taskTypeId ?? null;
    if (input.estimateMinutes !== null || isOngoing) {
      if (!planned) {
        throw new AppError('invalid_planned_type', 422, { taskTypeId: input.taskTypeId });
      }
      typeId = planned.row.typeId;
    }
    if (typeId === null) return { changed: false };

    await saveStep(
      tx,
      task,
      typeId,
      {
        estimateMinutes: input.estimateMinutes,
        isOngoing,
        plannedAssigneeId: existing?.plannedAssigneeId ?? null,
      },
      plannerOf(actor),
      ctx.now,
    );
    io.emit({
      type: 'task.planned_estimate_set',
      entityType: 'task',
      entityId: task.id,
      payload: {
        taskTypeId: typeId,
        before,
        after: input.estimateMinutes,
        // Only about Contínua steps, so the hours of every other step read as they always did.
        ...(wasOngoing || isOngoing ? { wasOngoing, isOngoing } : {}),
      },
    });
    return { changed: true };
  },
});
