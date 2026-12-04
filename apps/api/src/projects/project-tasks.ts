// The read behind the project page's Tarefas (`GET /projects/:id/tasks`): Empresa › Tarefas' table
// (company-lists/task-table.ts) kept to the project. A project the person cannot see is a 404.
import { assertCanSee, type Db } from '@rr/db';
import type { Actor, ProjectTaskPage, projectTaskQuery } from '@rr/shared';
import type { z } from 'zod';
import { taskTable } from '../company-lists/task-table.js';

type Query = z.output<typeof projectTaskQuery>;

export async function projectTasks(
  db: Db,
  actor: Actor,
  projectId: string,
  query: Query,
  timeZone: string,
  now: Date,
): Promise<ProjectTaskPage> {
  await assertCanSee('project', db, actor, projectId);
  return taskTable(db, actor, { ...query, projectId, subtasks: 'all' }, timeZone, now);
}
