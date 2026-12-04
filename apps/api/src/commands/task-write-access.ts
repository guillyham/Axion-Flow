// Shared task-write checks, also used by personal rules without importing command definitions.
import { canEditTask, taskAssignees, type Db, type Tx } from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { assertCan, taskWritePermission } from './permissions.js';
type TaskOwner = { id: string; createdBy: string | null };

export async function isOwnTask(db: Db | Tx, actor: Actor, task: TaskOwner): Promise<boolean> {
  const userId = actor.kind === 'user' ? actor.userId : null;
  if (userId === null) return false;
  if (task.createdBy !== null && task.createdBy.toUpperCase() === userId.toUpperCase()) return true;
  const [assigned] = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, task.id), eq(taskAssignees.userId, userId)));
  return assigned !== undefined;
}
export async function assertCanEditTask(db: Db | Tx, actor: Actor, taskId: string) {
  if (await canEditTask(db, actor, taskId)) return;
  throw new AppError(
    'forbidden',
    403,
    { reason: 'follower_only' },
    'Following a task lets you read it and comment, nothing more',
  );
}
export async function assertCanWriteTask(
  db: Db | Tx,
  actor: Actor,
  task: TaskOwner,
): Promise<void> {
  await assertCanEditTask(db, actor, task.id);
  await assertCan(db, actor, taskWritePermission(await isOwnTask(db, actor, task)));
}
