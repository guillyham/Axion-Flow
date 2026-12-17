// The read behind one project's page (`GET /projects/:id`): the project itself and Estatísticas —
// delivered tasks out of all, hours worked out of the estimate, the people involved and the
// Burnup. Everything counts only the tasks the person can see; a project they cannot see is a 404
// (`assertCanSee`, visibility.ts).
import {
  assertCanSee,
  boardStages,
  clients,
  projects,
  taskAssignees,
  tasks,
  timeEntries,
  users,
  visibleTasks,
  type Db,
} from '@rr/db';
import { AppError, localDate, type Actor, type ProjectDetailResponse } from '@rr/shared';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { viewersOf } from '../commands/project-viewers.js';
import { readRunningDays, totalSeconds } from '../time/running-time.js';
import { burnupPoints, type BurnupTask } from './burnup.js';

/** The tasks of the project the actor can see. */
export function visibleTasksOfProject(db: Db, actor: Actor, projectId: string): SQL {
  return and(eq(tasks.projectId, projectId), visibleTasks(db, actor))!;
}

const isDone = sql<boolean>`${boardStages.timeBehaviour} = 'done'`.mapWith(Boolean);

async function projectRow(db: Db, actor: Actor, projectId: string) {
  await assertCanSee('project', db, actor, projectId);
  const [row] = await db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, projectId));
  if (!row) throw new AppError('not_found', 404);
  return row;
}

/** Each visible task's creation and delivery, for the counts and the Burnup. */
async function taskFacts(db: Db, actor: Actor, projectId: string) {
  return db
    .select({
      createdAt: tasks.createdAt,
      enteredStageAt: tasks.enteredStageAt,
      estimateMinutes: tasks.estimateMinutes,
      isDelivered: isDone,
    })
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .where(visibleTasksOfProject(db, actor, projectId));
}

/** All the time on the project's visible tasks, running timers up to `now`. */
async function workedSeconds(db: Db, actor: Actor, projectId: string, now: Date): Promise<number> {
  const running = await readRunningDays(
    db,
    actor.companyId,
    now,
    visibleTasksOfProject(db, actor, projectId),
  );
  const [row] = await db
    .select({
      seconds: sql<number>`cast(coalesce(sum(${timeEntries.durationSeconds}), 0) as bigint)`,
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .where(visibleTasksOfProject(db, actor, projectId));
  return Number(row?.seconds ?? 0) + totalSeconds(running);
}

/** "Envolvidos": everyone assigned to a visible task of the project, by name. */
async function peopleInvolved(db: Db, actor: Actor, projectId: string) {
  return db
    .selectDistinct({ id: users.id, name: users.name })
    .from(taskAssignees)
    .innerJoin(tasks, eq(tasks.id, taskAssignees.taskId))
    .innerJoin(users, eq(users.id, taskAssignees.userId))
    .where(visibleTasksOfProject(db, actor, projectId))
    .orderBy(asc(users.name));
}

export async function projectDetail(
  db: Db,
  actor: Actor,
  projectId: string,
  timeZone: string,
  now: Date,
): Promise<ProjectDetailResponse> {
  const { project, clientName } = await projectRow(db, actor, projectId);
  const [facts, worked, people, viewers] = await Promise.all([
    taskFacts(db, actor, project.id),
    workedSeconds(db, actor, project.id, now),
    peopleInvolved(db, actor, project.id),
    viewersOf(db, project.id),
  ]);

  const dayOf = (at: Date) => localDate(at, timeZone);
  const burnupTasks: BurnupTask[] = facts.map((task) => ({
    createdOn: dayOf(task.createdAt),
    // In a done stage, the task entered it when it was delivered.
    deliveredOn: task.isDelivered ? dayOf(task.enteredStageAt) : null,
  }));
  const createdDays = burnupTasks.map((task) => task.createdOn).sort();
  const firstDay = createdDays[0] ?? dayOf(project.createdAt);

  return {
    id: project.id,
    name: project.name,
    clientId: project.clientId,
    clientName,
    isClosed: project.isClosed,
    isVisibleToEveryone: project.isVisibleToEveryone,
    viewerUserIds: viewers.viewerUserIds,
    viewerTeamIds: viewers.viewerTeamIds,
    description: project.description,
    startsOn: project.startsOn,
    desiredDueOn: project.desiredDueOn,
    closedAt: project.closedAt?.toISOString() ?? null,
    createdAt: project.createdAt.toISOString(),
    taskCount: facts.length,
    deliveredTaskCount: facts.filter((task) => task.isDelivered).length,
    estimateMinutes: facts.reduce((sum, task) => sum + (task.estimateMinutes ?? 0), 0),
    workedSeconds: worked,
    people,
    burnup: burnupPoints(burnupTasks, firstDay, dayOf(now)),
  };
}
