// An opaque revision of the exact task values read by an editor, including its assignees.
// Value fingerprints also work for imported tasks and writes in the same millisecond.
import { createHash } from 'node:crypto';
import type { tasks } from '@rr/db';

export function taskVersion(
  task: typeof tasks.$inferSelect,
  assigneeIds: readonly string[],
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        task.id,
        task.title,
        task.description,
        task.boardId,
        task.stageId,
        task.position,
        task.projectId,
        task.typeId,
        task.desiredStartAt,
        task.desiredDueAt,
        task.isUrgent,
        task.isClosed,
        task.estimateMinutes,
        task.isOngoing,
        task.updatedAt,
        [...assigneeIds].map((id) => id.toUpperCase()).sort(),
      ]),
    )
    .digest('hex');
}
