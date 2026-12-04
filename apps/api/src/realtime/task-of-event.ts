// Which task an event about a task's parts (time, comments, files) is about. Those events name
// their task in the payload, not as their entity, and the relay needs it to know who may hear them.
import type { StoredEvent } from '@rr/shared';

/** The `taskId` a payload names: created events in `after`, edits and deletes at the top. */
function taskIdIn(payload: unknown): string | null {
  const { taskId, after } = payload as { taskId?: unknown; after?: { taskId?: unknown } };
  const named = after?.taskId ?? taskId;
  return typeof named === 'string' ? named : null;
}

/** The task a time event is about (every one names `taskId`), or null for any other event. */
export function taskOfTimeEntry(event: StoredEvent): string | null {
  if (!event.type.startsWith('time_entry.') || event.entityType !== 'time_entry') return null;
  return taskIdIn(event.payload);
}

/** The task a comment or file event is about, or null for any other event. */
export function taskOfCommentOrFile(event: StoredEvent): string | null {
  const isComment = event.type.startsWith('comment.') && event.entityType === 'comment';
  const isFile = event.type.startsWith('attachment.') && event.entityType === 'attachment';
  if (!isComment && !isFile) return null;
  return taskIdIn(event.payload);
}
