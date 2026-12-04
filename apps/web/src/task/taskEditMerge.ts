// Three-way field comparisons, followed by a revision-checked save: never a blind retry.
import type { TaskResponse, UpdateTaskBody } from '@rr/shared';
import { api } from '../api.js';
import { taskEditConflict } from './taskConflicts.js';

export type EditValues = Record<string, unknown>;

/** The editable values, including the assignee list rather than its display names. */
export function editValues(task: TaskResponse): EditValues {
  return {
    title: task.title,
    description: task.description,
    projectId: task.projectId,
    typeId: task.typeId,
    desiredStartAt: task.desiredStartAt,
    desiredDueAt: task.desiredDueAt,
    isUrgent: task.isUrgent,
    estimateMinutes: task.estimateMinutes,
    isOngoing: task.isOngoing,
    assigneeIds: task.assignees?.map((person) => person.id),
  };
}

/** These two fields also change each other in the command, so compare them together. */
export function editFields(changes: UpdateTaskBody): string[] {
  const fields = new Set(
    Object.keys(changes).filter((field) => field !== 'expectedVersion' && field !== 'editLeaseId'),
  );
  if (fields.has('estimateMinutes') || fields.has('isOngoing')) {
    fields.add('estimateMinutes');
    fields.add('isOngoing');
  }
  return [...fields];
}

export function sameEditValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    const canonical = (values: unknown[]) =>
      values.map((value) => String(value).toUpperCase()).sort();
    return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
  }
  return left === right;
}

export function conflictingEditFields(
  base: EditValues | undefined,
  current: EditValues,
  changes: UpdateTaskBody,
): string[] {
  const intended: EditValues = { ...changes };
  if (changes.isOngoing === true) intended.estimateMinutes = null;
  if (typeof changes.estimateMinutes === 'number') intended.isOngoing = false;
  const fields = editFields(changes);
  const conflicts = fields.filter((field) => {
    if (!base || base[field] === undefined || current[field] === undefined) return true;
    return (
      !sameEditValue(base[field], current[field]) &&
      !(intended[field] !== undefined && sameEditValue(intended[field], current[field]))
    );
  });
  if (conflicts.includes('estimateMinutes') || conflicts.includes('isOngoing'))
    return fields.filter(
      (field) => conflicts.includes(field) || field === 'estimateMinutes' || field === 'isOngoing',
    );
  return conflicts;
}

/** Choosing saved conflicting values must not discard independent edits in the same save. */
export function independentChanges(
  base: EditValues | undefined,
  current: EditValues,
  changes: UpdateTaskBody,
): UpdateTaskBody {
  const conflicts = new Set(conflictingEditFields(base, current, changes));
  const independent: UpdateTaskBody = Object.fromEntries(
    Object.entries(changes).filter(
      ([field]) => field !== 'expectedVersion' && field !== 'editLeaseId' && !conflicts.has(field),
    ),
  );
  return independent.description !== undefined && changes.editLeaseId
    ? { ...independent, editLeaseId: changes.editLeaseId }
    : independent;
}

/** Every retry still uses the server's lock and exact revision check, including a racing edit. */
export async function saveTaskEdit(
  number: number,
  changes: UpdateTaskBody,
  base: EditValues | undefined,
  write = api.updateTask,
): Promise<TaskResponse> {
  let pending = changes;
  for (let attempt = 0; ; attempt++) {
    try {
      return await write(number, pending);
    } catch (error) {
      const conflict = taskEditConflict(error, pending);
      if (
        !conflict ||
        attempt >= 3 ||
        conflictingEditFields(base, conflict.current, changes).length > 0
      )
        throw error;
      pending = { ...changes, expectedVersion: conflict.current.version };
    }
  }
}

/** Advance own queued drafts without treating someone else's merged fields as own edits. */
export function rememberOwnEdit(
  bases: Map<string, EditValues>,
  saved: TaskResponse,
  changes: UpdateTaskBody,
) {
  const values = editValues(saved);
  const own = Object.fromEntries(editFields(changes).map((field) => [field, values[field]]));
  for (const [version, base] of bases) bases.set(version, { ...base, ...own });
  if (saved.version) bases.set(saved.version, values);
}

/**
 * The revisions this screen's own saves made: each revision a save was accepted on, and the one
 * that save made. Nothing else happened between the two, so a later save still sent on the older
 * one (the description editor keeps the revision it opened on, Description.tsx) can start from the
 * newer one instead of meeting a conflict that is only its own earlier save.
 */
export type OwnRevisions = Map<string, string>;

/** Records that a save accepted on `sentOn` made `made`. */
export function rememberOwnRevision(
  ownRevisions: OwnRevisions,
  sentOn: string | undefined,
  made: string | undefined,
) {
  if (sentOn && made && sentOn !== made) ownRevisions.set(sentOn, made);
}

/**
 * The newest revision reached from `version` through this screen's own saves alone. A revision
 * someone else's change made has no entry, so a save sent on one before it is still checked.
 */
export function latestOwnRevision(
  ownRevisions: OwnRevisions,
  version: string | undefined,
): string | undefined {
  if (version === undefined) return undefined;
  let latest = version;
  const seen = new Set([latest]);
  for (
    let next = ownRevisions.get(latest);
    next && !seen.has(next);
    next = ownRevisions.get(latest)
  ) {
    latest = next;
    seen.add(next);
  }
  return latest;
}
