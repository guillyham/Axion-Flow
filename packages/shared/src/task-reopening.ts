// Reopening requires the profile switch and assignment, with a company-admin exception.
import { can, type PermissionHolder } from './permissions.js';
export function mayReopenTask(
  holder: PermissionHolder,
  userId: string | null,
  assigneeIds: readonly string[],
): boolean {
  if (!can(holder, 'tasks.reopen')) return false;
  if (holder.isAdministrator) return true;
  return userId !== null && assigneeIds.some((id) => id.toUpperCase() === userId.toUpperCase());
}
