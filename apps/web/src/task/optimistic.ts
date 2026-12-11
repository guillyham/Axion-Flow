// What the task screen shows while a change is on its way: the task with the change already in,
// so a ticked box or a new title shows at once. The server's answer then replaces it (or, on an
// error, the task is reloaded).
import type { TaskResponse, UpdateTaskBody } from '@rr/shared';

/**
 * `task` with `changes` applied. Assignees are looked up in `names`; unknown ones wait. Someone
 * just put on by the person can be taken off by them too.
 */
export function withChanges(
  task: TaskResponse,
  changes: UpdateTaskBody,
  names: ReadonlyMap<string, string>,
): TaskResponse {
  const { assigneeIds, expectedVersion: _, editLeaseId: _lease, ...fields } = changes;
  const shown: TaskResponse = { ...task, ...fields };
  if (assigneeIds === undefined) return shown;
  const assignees = assigneeIds.flatMap((id) => {
    const already = task.assignees.find((person) => person.id === id);
    if (already) return [already];
    const name = names.get(id);
    return name === undefined ? [] : [{ id, name, canUnassign: true }];
  });
  return { ...shown, assignees };
}
