// A personal rule's conditions (Se) against the task as it is when the rule runs (plan 2026-12-03,
// batch 1). The facts are read fresh in the run's own transaction, so a rule never acts on what
// the task was when the triggering event happened.
import { boardStages, taskAssignees, taskTags, type Tx } from '@rr/db';
import type { PersonalAutomationConditions } from '@rr/shared';
import { eq } from 'drizzle-orm';

/** What the conditions look at. */
export type TaskFacts = {
  boardId: string;
  projectId: string | null;
  typeId: string | null;
  stageId: string;
  isUrgent: boolean;
  /** In a `done` column: delivered or aborted. */
  isFinished: boolean;
  tagIds: string[];
  assigneeIds: string[];
};

type TaskRow = {
  id: string;
  boardId: string;
  projectId: string | null;
  typeId: string | null;
  stageId: string;
  isUrgent: boolean;
};

export async function readTaskFacts(tx: Tx, task: TaskRow): Promise<TaskFacts> {
  const [stage] = await tx
    .select({ timeBehaviour: boardStages.timeBehaviour })
    .from(boardStages)
    .where(eq(boardStages.id, task.stageId));
  const tags = await tx
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, task.id));
  const assignees = await tx
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, task.id));
  return {
    boardId: task.boardId,
    projectId: task.projectId,
    typeId: task.typeId,
    stageId: task.stageId,
    isUrgent: task.isUrgent,
    isFinished: stage?.timeBehaviour === 'done',
    tagIds: tags.map((row) => row.tagId),
    assigneeIds: assignees.map((row) => row.userId),
  };
}

/** Ids compare without case, as the API accepts them in any case. */
function same(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && left.toUpperCase() === right.toUpperCase();
}

function includesId(ids: string[], wanted: string): boolean {
  return ids.some((id) => same(id, wanted));
}

/** Whether every condition the rule sets holds for the task; `ownerId` is the rule's owner. */
export function conditionsMatch(
  conditions: PersonalAutomationConditions,
  task: TaskFacts,
  ownerId: string,
): boolean {
  if (conditions.boardId !== null && !same(conditions.boardId, task.boardId)) return false;
  if (conditions.projectId !== null && !same(conditions.projectId, task.projectId)) return false;
  if (conditions.taskTypeId !== null && !same(conditions.taskTypeId, task.typeId)) return false;
  if (conditions.stageId !== null && !same(conditions.stageId, task.stageId)) return false;
  if (conditions.tag !== null) {
    const hasTag = includesId(task.tagIds, conditions.tag.tagId);
    if (hasTag !== (conditions.tag.presence === 'has')) return false;
  }
  if (conditions.urgency !== null && task.isUrgent !== (conditions.urgency === 'urgent'))
    return false;
  if (conditions.assignee !== null) {
    const isAssignee = includesId(task.assigneeIds, ownerId);
    if (isAssignee !== (conditions.assignee === 'me')) return false;
  }
  if (conditions.delivery !== null && task.isFinished !== (conditions.delivery === 'finished'))
    return false;
  return true;
}
