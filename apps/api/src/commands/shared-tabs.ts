// The tabs a share puts into someone's preferences (Compartilhar, owner request 2026-12-09). The
// server writes the receiver's `taskTabs` while their app may be open with an older copy, which it
// saves whole. So a tab whose share is still unopened is never dropped by such a save
// (`keepUnopenedSharedTabs`, used by users.updatePreferences): closing it marks the share opened
// first (tasks.markShareOpened).
import { taskShares, tasks, type Tx } from '@rr/db';
import { MAX_TASK_TABS } from '@rr/shared';
import { and, eq, isNull } from 'drizzle-orm';

/** The numbers of the tasks shared with the person whose tabs they have not opened yet. */
export async function unopenedSharedTaskNumbers(tx: Tx, userId: string): Promise<Set<number>> {
  const rows = await tx
    .selectDistinct({ number: tasks.number })
    .from(taskShares)
    .innerJoin(tasks, eq(tasks.id, taskShares.taskId))
    .where(and(eq(taskShares.sharedWithUserId, userId), isNull(taskShares.openedAt)));
  return new Set(rows.map((row) => row.number));
}

/**
 * `taskNumber` added at the end of `tabs`, unless it is there already. At `MAX_TASK_TABS` the
 * leftmost tab that is not itself an unopened share (`unopened`) goes, else the leftmost.
 */
export function withSharedTab(
  tabs: readonly number[],
  taskNumber: number,
  unopened: ReadonlySet<number>,
): number[] {
  if (tabs.includes(taskNumber)) return [...tabs];
  let kept = [...tabs];
  while (kept.length >= MAX_TASK_TABS) {
    const ordinary = kept.findIndex((tab) => !unopened.has(tab));
    kept.splice(ordinary === -1 ? 0 : ordinary, 1);
  }
  return [...kept, taskNumber];
}

/**
 * The tabs a save asks for (`next`), with every unopened shared tab of the stored ones (`stored`)
 * that the save left out put back where it was. A window that had not heard of a share saves its
 * older tabs; the share must not disappear because of that.
 */
export function keepUnopenedSharedTabs(
  stored: readonly number[],
  next: readonly number[],
  unopened: ReadonlySet<number>,
): number[] {
  const result = [...next];
  stored.forEach((tab, storedIndex) => {
    if (!unopened.has(tab) || result.includes(tab)) return;
    result.splice(Math.min(storedIndex, result.length), 0, tab);
  });
  return result;
}
