// Read only visible task metadata; restricted project identities never enter an answer.
import {
  boards,
  boardStages,
  canSeeBoard,
  projects,
  taskAssignees,
  tasks,
  taskTypes,
  users,
  visibleProjectIds,
  visibleTasks,
  type Db,
} from '@rr/db';
import type { Actor, AskTask } from '@rr/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
export type AskTaskContext = {
  id: string;
  companyId: string;
  task: AskTask;
  createdAt: Date;
  runrunitStartedAt: Date | null;
  runrunitClosedAt: Date | null;
  assignees: { id: string; name: string }[];
};
export async function askTaskContexts(
  db: Db,
  actor: Actor,
  numbers: number[],
): Promise<Map<number, AskTaskContext>> {
  if (!numbers.length) return new Map();
  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      boardId: tasks.boardId,
      boardName: boards.name,
      stageId: tasks.stageId,
      stageName: boardStages.name,
      projectId: projects.id,
      projectName: projects.name,
      typeId: taskTypes.id,
      typeName: taskTypes.name,
      delivered: sql<number>`${boardStages.timeBehaviour} = 'done' and not ${boardStages.isAborted}`,
      createdAt: tasks.createdAt,
      runrunitStartedAt: tasks.runrunitStartedAt,
      runrunitClosedAt: tasks.runrunitClosedAt,
    })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(
      boardStages,
      and(eq(boardStages.id, tasks.stageId), eq(boardStages.boardId, tasks.boardId)),
    )
    .leftJoin(
      projects,
      and(eq(projects.id, tasks.projectId), inArray(projects.id, visibleProjectIds(db, actor))),
    )
    .leftJoin(
      taskTypes,
      and(eq(taskTypes.id, tasks.typeId), eq(taskTypes.companyId, actor.companyId)),
    )
    .where(
      and(
        eq(tasks.companyId, actor.companyId),
        inArray(tasks.number, numbers),
        visibleTasks(db, actor),
      ),
    );
  if (!rows.length) return new Map();
  const boardAccess = new Map(
    await Promise.all(
      [...new Set(rows.map((row) => row.boardId))].map(
        async (id) => [id, await canSeeBoard(db, actor, id)] as const,
      ),
    ),
  );
  const assignees = await db
    .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
    .from(taskAssignees)
    .innerJoin(users, and(eq(users.id, taskAssignees.userId), eq(users.companyId, actor.companyId)))
    .where(
      inArray(
        taskAssignees.taskId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(taskAssignees.position);
  return new Map(
    rows.map((row) => [
      row.number,
      {
        id: row.id,
        companyId: actor.companyId,
        createdAt: row.createdAt,
        runrunitStartedAt: row.runrunitStartedAt,
        runrunitClosedAt: row.runrunitClosedAt,
        assignees: assignees
          .filter((person) => person.taskId === row.id)
          .map(({ id, name }) => ({ id, name })),
        task: {
          number: row.number,
          title: row.title,
          board: {
            id: row.boardId,
            name: row.boardName,
            canOpen: boardAccess.get(row.boardId) ?? false,
          },
          stage: { id: row.stageId, name: row.stageName },
          project:
            row.projectId && row.projectName !== null
              ? { id: row.projectId, name: row.projectName }
              : null,
          type: row.typeId && row.typeName !== null ? { id: row.typeId, name: row.typeName } : null,
          isDelivered: Number(row.delivered) === 1,
        },
      },
    ]),
  );
}
