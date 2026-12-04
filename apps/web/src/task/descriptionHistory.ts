// An edit's own snapshots are the source of truth; never compare an old event to today's task.
import type { TaskLogEntryResponse } from '@rr/shared';
import type { DescriptionWritten } from './descriptionSessions.js';

export type DescriptionRevision = { before: string; after: string };

export function descriptionRevision(entry: TaskLogEntryResponse): DescriptionRevision | null {
  if (entry.type === 'task.created') return writtenAtCreation(entry);
  if (entry.type !== 'task.updated') return null;
  const snapshot = (value: unknown): string | null => {
    if (!value || typeof value !== 'object' || !('description' in value)) return null;
    if (value.description === null) return '';
    return typeof value.description === 'string' ? value.description : null;
  };
  const before = snapshot(entry.data.before);
  const after = snapshot(entry.data.after);
  if (before === null || after === null || before === after) return null;
  return { before, after };
}

/**
 * The creator's first writing that Registro folded into "criou a tarefa"
 * (descriptionSessions.ts); null when the entry carries none or it changed nothing.
 */
export function writtenAtCreation(entry: TaskLogEntryResponse): DescriptionRevision | null {
  const written = entry.data.descriptionWritten as DescriptionWritten | undefined;
  if (!written || written.before === written.after) return null;
  return { before: written.before, after: written.after };
}

/** How many saves the creator's first writing took; 0 when none were folded in. */
export function savesWrittenAtCreation(entry: TaskLogEntryResponse): number {
  if (entry.type !== 'task.created') return 0;
  const written = entry.data.descriptionWritten as DescriptionWritten | undefined;
  return written?.saves ?? 0;
}
