// The tab a share puts into someone's preferences (Compartilhar, owner request 2026-12-09). The
// server writes the receiver's `taskTabs` at once; their app, maybe open with an older copy, may
// save over it. That save is taken as sent: the share stays unopened, `/auth/me` lists it in
// `sharedTabs`, and the web app puts the tab back (task/useSharedTabs.ts). An earlier version put
// such tabs back on every save, which lost the person's own new tab at the 30-tab cap and made a
// tab unclosable in a window that missed the share (final review, 2026-12-09).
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
