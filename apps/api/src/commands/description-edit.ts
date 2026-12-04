// Ephemeral editor coordination. Call while holding the task row, just like description writes.
// Lease renewals are operational metadata, like sessions: they are not permanent domain events.
import { taskDescriptionEdits, users, type Db, type Tx } from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { and, eq, gt } from 'drizzle-orm';

export async function activeDescriptionEdit(db: Db | Tx, taskId: string, now: Date) {
  const [lease] = await db
    .select({
      userId: taskDescriptionEdits.userId,
      leaseId: taskDescriptionEdits.leaseId,
      name: users.name,
      expiresAt: taskDescriptionEdits.expiresAt,
    })
    .from(taskDescriptionEdits)
    .innerJoin(users, eq(users.id, taskDescriptionEdits.userId))
    .where(and(eq(taskDescriptionEdits.taskId, taskId), gt(taskDescriptionEdits.expiresAt, now)))
    // The visibility read can predate waiting for the task lock. Use a current locking read,
    // otherwise REPEATABLE READ could let both waiters see the earlier empty lease table.
    .for('share');
  return lease;
}

export function publicDescriptionEditor(lease: Awaited<ReturnType<typeof activeDescriptionEdit>>) {
  return lease
    ? { userId: lease.userId, name: lease.name, expiresAt: lease.expiresAt.toISOString() }
    : null;
}

export async function assertDescriptionEditor(
  tx: Tx,
  actor: Actor,
  taskId: string,
  now: Date,
  leaseId: string | undefined,
) {
  const lease = await activeDescriptionEdit(tx, taskId, now);
  if (lease && (actor.userId !== lease.userId || leaseId !== lease.leaseId))
    throw new AppError('task_editing', 409, { editor: publicDescriptionEditor(lease) });
  if (!lease && leaseId !== undefined) throw new AppError('task_edit_expired', 409);
}
