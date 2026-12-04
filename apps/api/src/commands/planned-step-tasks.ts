// The tasks a board rule's run made from a task's Planejamento rows (owner's combined Tarefas
// encadeadas, 2026-12-03): once the rule has created its task, each row of the source's chain
// shows the real task instead of the plan, "#64229 Título · Backlog". The created task stands for
// the rule's own type; each of its chain steps, once created, for that step's type. Only tasks the
// person sees are listed; a hidden one leaves the row as planned.
import { boardStages, canSeeTask, taskFollowups, tasks, type Tx } from '@rr/db';
import type { Actor, ChainTaskResponse } from '@rr/shared';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { namedAssigneesOf } from './tasks.js';

/** The created task and its steps' tasks, by type id (upper case), the newest round first wins. */
export async function tasksOfCreatedSteps(
  tx: Tx,
  actor: Actor,
  createdTaskId: string,
): Promise<Map<string, ChainTaskResponse>> {
  const stepTasks = await tx
    .select({ id: taskFollowups.createdTaskId })
    .from(taskFollowups)
    .where(and(eq(taskFollowups.taskId, createdTaskId), isNotNull(taskFollowups.createdTaskId)))
    .orderBy(desc(taskFollowups.round), desc(taskFollowups.position));
  const ids = [createdTaskId, ...stepTasks.flatMap((step) => (step.id === null ? [] : [step.id]))];
  const rows = await tx
    .select({
      id: tasks.id,
      typeId: tasks.typeId,
      number: tasks.number,
      title: tasks.title,
      stageName: boardStages.name,
      timeBehaviour: boardStages.timeBehaviour,
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(inArray(tasks.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const assignees = await namedAssigneesOf(tx, ids);

  const byType = new Map<string, ChainTaskResponse>();
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || row.typeId === null) continue;
    const typeId = row.typeId.toUpperCase();
    if (byType.has(typeId) || !(await canSeeTask(tx, actor, row.id))) continue;
    byType.set(typeId, {
      number: row.number,
      title: row.title,
      stageName: row.stageName,
      isDone: row.timeBehaviour === 'done',
      assignees: assignees.get(row.id) ?? [],
    });
  }
  return byType;
}
