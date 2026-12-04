// One Registro entry per description editing session, not one per autosave.
//
// The editor saves by itself while someone writes (Description.tsx), and each save is its own
// `task.updated` event: the permanent history keeps every one. Registro reads better with the
// whole session as one change, so saves of the description alone, by the same person, next to each
// other in the log (nothing else happened between them) and on the same day, show as one entry:
// the text before the first save and after the last, at the time of the last. A pause does not
// split a session (owner, 2026-12-03: writing a task in several sittings is one change); someone
// else's activity or a new day does, because others may have read the text in between.
//
// The creator's own first writing, right after "criou a tarefa" and the same day, folds into that
// entry instead: it carries `descriptionWritten` (the text at creation, the text after the last
// save, and how many saves), which Registro opens like any description change.
import type { TaskLogEntryResponse } from '@rr/shared';
import { isSameLocalDay } from './when.js';

/** The log's entries and the chain history's (which also say whose task the entry is). */
type LogEntry = TaskLogEntryResponse & { taskNumber?: number };

/** What the creator wrote into a new task's description in the saves folded into its creation. */
export type DescriptionWritten = { before: string; after: string; saves: number };

/** A `task.updated` that changed the description and nothing else. */
function isDescriptionOnlySave(entry: LogEntry): boolean {
  if (entry.type !== 'task.updated') return false;
  const changedFields = (snapshot: unknown) =>
    snapshot && typeof snapshot === 'object' ? Object.keys(snapshot) : [];
  const before = changedFields(entry.data.before);
  const after = changedFields(entry.data.after);
  return before.length === 1 && before[0] === 'description' && after.join() === 'description';
}

/**
 * Whether `later`, the entry right after `earlier` in the task's history, joins its session: a
 * description save by the same person, on the same task and day, after another such save or after
 * that person creating the task.
 */
function continuesSession(earlier: LogEntry, later: LogEntry): boolean {
  if (!isDescriptionOnlySave(later)) return false;
  if (!isDescriptionOnlySave(earlier) && earlier.type !== 'task.created') return false;
  if (earlier.actor === null || earlier.actor.id !== later.actor?.id) return false;
  if (earlier.taskNumber !== later.taskNumber) return false;
  return isSameLocalDay(earlier.at, later.at);
}

/** The description snapshot in an event's `before`/`after`; '' when it had none. */
function descriptionIn(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== 'object' || !('description' in snapshot)) return '';
  return typeof snapshot.description === 'string' ? snapshot.description : '';
}

/** Which way a list runs: Registro's Lista shows the newest first, the chain's tree the oldest. */
export type LogOrder = 'newest-first' | 'oldest-first';

/**
 * The session as one entry. It keeps the first save's id, so an entry opened on screen stays open
 * while the session goes on, and the last save's time. Saves in the same second have the same
 * time, so the list's order, not the time, says which came first.
 */
function sessionEntry<Entry extends LogEntry>(saves: Entry[], order: LogOrder): Entry {
  const oldestFirst = order === 'oldest-first' ? saves : [...saves].reverse();
  const first = oldestFirst[0]!;
  const last = oldestFirst.at(-1)!;
  if (first.type === 'task.created') return creationWithWriting(first, oldestFirst.slice(1));
  return {
    ...last,
    id: first.id,
    data: { ...last.data, before: first.data.before, after: last.data.after },
  };
}

/** "Criou a tarefa", at its own time, carrying what the creator then wrote in `saves`. */
function creationWithWriting<Entry extends LogEntry>(creation: Entry, saves: Entry[]): Entry {
  const descriptionWritten: DescriptionWritten = {
    before: descriptionIn(creation.data.after),
    after: descriptionIn(saves.at(-1)!.data.after),
    saves: saves.length,
  };
  return { ...creation, data: { ...creation.data, descriptionWritten } };
}

/** The entries, in the same order, with each description editing session as one. */
export function mergeDescriptionSessions<Entry extends LogEntry>(
  entries: readonly Entry[],
  order: LogOrder,
): Entry[] {
  const sessions: Entry[][] = [];
  for (const entry of entries) {
    const current = sessions.at(-1);
    const previous = current?.at(-1);
    const joins =
      previous !== undefined &&
      (order === 'oldest-first'
        ? continuesSession(previous, entry)
        : continuesSession(entry, previous));
    if (current && joins) current.push(entry);
    else sessions.push([entry]);
  }
  return sessions.map((saves) => (saves.length === 1 ? saves[0]! : sessionEntry(saves, order)));
}
