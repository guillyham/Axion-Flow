// The steps of Tarefas encadeadas not created yet that someone was picked to do, as work of that
// person in the sprint the step's task will be created on (owner, 2026-12-03, option A). Two kinds:
// a step of a task's own chain (Tarefas seguintes), created on the main task's board, with its
// Duração máxima as its hours; and a step a "Criar em outro quadro" rule will create, on the
// rule's target, with the hours Planejamento agreed (planned-rule-work.ts). Only sprint boards with
// dates count, as for assigned tasks (person-load.ts), and only steps of tasks the viewer sees.
// A created step is the real task from then on, so it is never read here.
import {
  boardStages,
  boards,
  taskFollowups,
  taskTypes,
  tasks,
  visibleTasks,
  type Db,
} from '@rr/db';
import type { Actor, CivilPeriod } from '@rr/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { plannedRuleSteps } from './planned-rule-work.js';

/** A planned step on a person: what it is, its hours, and the sprint it will be created on. */
export type PlannedPersonStep = {
  userId: string;
  /** The task whose chain or Planejamento holds the step. */
  number: number;
  /** The step's name: its planned title, or its type. */
  title: string;
  typeId: string;
  minutes: number;
  boardId: string;
  boardName: string;
  sprintStartsOn: string;
  sprintEndsOn: string;
};

/** Each planned step of `userIds` that lands on a sprint meeting `period`. */
export async function plannedPersonWork(
  db: Db,
  viewer: Actor,
  input: { userIds: string[]; period: CivilPeriod; now: Date },
): Promise<PlannedPersonStep[]> {
  const [chainSteps, ruleSteps] = await Promise.all([
    plannedChainSteps(db, viewer, input.userIds, input.period),
    plannedRuleStepsOn(db, viewer, input),
  ]);
  return [...chainSteps, ...ruleSteps];
}

/** Sprint boards whose dates meet the period. */
function sprintMeets(period: CivilPeriod) {
  return and(
    eq(boards.isSprint, true),
    isNotNull(boards.sprintStartsOn),
    isNotNull(boards.sprintEndsOn),
    lte(boards.sprintStartsOn, period.endsOn),
    gte(boards.sprintEndsOn, period.startsOn),
  );
}

/** Steps of the tasks' own chains, picked for one of the people, on the main task's sprint. */
async function plannedChainSteps(
  db: Db,
  viewer: Actor,
  userIds: string[],
  period: CivilPeriod,
): Promise<PlannedPersonStep[]> {
  const rows = await db
    .select({
      userId: taskFollowups.plannedAssigneeId,
      number: tasks.number,
      title: sql<string>`coalesce(${taskFollowups.plannedTitle}, ${taskTypes.name})`,
      typeId: taskFollowups.typeId,
      minutes: taskFollowups.maxDurationMinutes,
      boardId: boards.id,
      boardName: boards.name,
      sprintStartsOn: boards.sprintStartsOn,
      sprintEndsOn: boards.sprintEndsOn,
    })
    .from(taskFollowups)
    .innerJoin(tasks, eq(tasks.id, taskFollowups.taskId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .innerJoin(taskTypes, eq(taskTypes.id, taskFollowups.typeId))
    .where(
      and(
        inArray(taskFollowups.plannedAssigneeId, userIds),
        isNull(taskFollowups.createdTaskId),
        isNotNull(taskFollowups.maxDurationMinutes),
        eq(boardStages.isAborted, false),
        sprintMeets(period),
        visibleTasks(db, viewer),
      ),
    );
  return rows.map((row) => ({
    ...row,
    userId: row.userId!,
    minutes: row.minutes!,
    sprintStartsOn: row.sprintStartsOn!,
    sprintEndsOn: row.sprintEndsOn!,
  }));
}

/** Steps rules will create, picked for one of the people, on a sprint meeting the period. */
async function plannedRuleStepsOn(
  db: Db,
  viewer: Actor,
  input: { userIds: string[]; period: CivilPeriod; now: Date },
): Promise<PlannedPersonStep[]> {
  const people = new Set(input.userIds);
  const steps = (
    await db.transaction((tx) => plannedRuleSteps(tx, viewer, viewer.companyId, input.now))
  ).filter((step) => step.plannedAssigneeId !== null && people.has(step.plannedAssigneeId));
  if (steps.length === 0) return [];
  const targetIds = [...new Set(steps.map((step) => step.targetBoardId))];
  const sprints = await db
    .select({
      id: boards.id,
      name: boards.name,
      sprintStartsOn: boards.sprintStartsOn,
      sprintEndsOn: boards.sprintEndsOn,
    })
    .from(boards)
    .where(and(inArray(boards.id, targetIds), sprintMeets(input.period)));
  const sprintById = new Map(sprints.map((sprint) => [sprint.id, sprint]));
  return steps.flatMap((step) => {
    const sprint = sprintById.get(step.targetBoardId);
    if (!sprint) return [];
    return [
      {
        userId: step.plannedAssigneeId!,
        number: step.sourceNumber,
        title: step.typeName,
        typeId: step.typeId,
        minutes: step.minutes,
        boardId: sprint.id,
        boardName: sprint.name,
        sprintStartsOn: sprint.sprintStartsOn!,
        sprintEndsOn: sprint.sprintEndsOn!,
      },
    ];
  });
}
