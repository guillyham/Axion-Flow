// Shared task-write checks, also used by personal rules without importing command definitions.
import { canEditTask, type Db, type Tx } from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { assertCan } from './permissions.js';
import type { TaskOwnership } from './reach.js';

export async function assertCanEditTask(db: Db | Tx, actor: Actor, taskId: string) {
  if (await canEditTask(db, actor, taskId)) return;
  throw new AppError(
    'forbidden',
    403,
    { reason: 'follower_only' },
    'Following a task lets you read it and comment, nothing more',
  );
}

/**
 * Throws `forbidden` unless the actor may write the task: where it may edit (visibility.ts
 * `canEditTask`: the task's board, or "pode editar"), and with Editar tarefas reaching it (its own
 * task, its team's or any, reach.ts).
 */
export async function assertCanWriteTask(
  db: Db | Tx,
  actor: Actor,
  task: TaskOwnership,
): Promise<void> {
  await assertCanEditTask(db, actor, task.id);
  await assertCan(db, actor, 'tasks.edit', { task });
}
