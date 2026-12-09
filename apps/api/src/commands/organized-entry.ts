// Organizar coluna, "Automático" (owner request 2026-12-09): where a task entering an automatic
// column goes. Creating a task in the column (new, clone, follow-up) and moving one in from
// another column or board all ask here first; a move inside the column does not, so people still
// place cards by hand there.
//
// The task goes right above the first card, top to bottom, that comes later than it in the
// board's order (organize-order.ts), so it lands at the bottom of its own group and nothing else
// moves; with no such card, at the end. Every task in the column counts, also those the actor does
// not see: this only picks a position and shows nothing.
import { boardStages, tasks, type Tx } from '@rr/db';
import { URGENT_ORGANIZE_ENTRY } from '@rr/shared';
import { and, asc, desc, eq, lt, ne, sql, type SQL } from 'drizzle-orm';
import { readOrganizeOrder, type OrganizeOrder } from './organize-order.js';

/** What of the entering task the order looks at. `id` is null for a task not created yet. */
export type EnteringTask = { id: string | null; typeId: string | null; isUrgent: boolean };

/** The positions on both sides of the gap the task goes into (null: nothing on that side). */
export type Gap = { lower: string | null; upper: string | null };

/**
 * Where the task matches in the order: the first entry it matches (being urgent, or its type), and
 * after every entry when it matches none. Organizar sorts by the same rank (stage-organize.ts).
 */
export function rankInOrder(task: Omit<EnteringTask, 'id'>, order: OrganizeOrder): number {
  const matches = (entry: string) =>
    entry === URGENT_ORGANIZE_ENTRY ? task.isUrgent : entry === task.typeId;
  const index = order.findIndex(matches);
  return index === -1 ? order.length : index;
}

/**
 * The same rank, as SQL over a `tasks` row. The ranks are written as numbers, not sent as
 * parameters: PostgreSQL would read parameters in a CASE as text and compare "10" before "2".
 */
function rankOfRow(order: OrganizeOrder): SQL<number> {
  const rank = (index: number) => sql.raw(String(index));
  const cases = order.map((entry, index) =>
    entry === URGENT_ORGANIZE_ENTRY
      ? sql`when ${tasks.isUrgent} then ${rank(index)}`
      : sql`when ${tasks.typeId} = ${entry} then ${rank(index)}`,
  );
  return sql<number>`(case ${sql.join(cases, sql` `)} else ${rank(order.length)} end)`;
}

/**
 * The gap a task entering stage `stageId` goes into when the stage is automatic and its board has
 * an order; null otherwise (the caller then places it as before). Call with the stage row locked.
 */
export async function organizedEntryGap(
  tx: Tx,
  stageId: string,
  task: EnteringTask,
): Promise<Gap | null> {
  const [stage] = await tx
    .select({ boardId: boardStages.boardId, isAutomatic: boardStages.isOrganizedAutomatically })
    .from(boardStages)
    .where(eq(boardStages.id, stageId));
  if (!stage?.isAutomatic) return null;
  const order = await readOrganizeOrder(tx, stage.boardId);
  if (order.length === 0) return null;

  const others = and(
    eq(tasks.stageId, stageId),
    task.id === null ? undefined : ne(tasks.id, task.id),
  );
  const [firstLater] = await tx
    .select({ position: tasks.position })
    .from(tasks)
    .where(and(others, sql`${rankOfRow(order)} > ${sql.raw(String(rankInOrder(task, order)))}`))
    .orderBy(asc(tasks.position))
    .limit(1)
    .for('share');
  const upper = firstLater?.position ?? null;
  const [above] = await tx
    .select({ position: tasks.position })
    .from(tasks)
    .where(and(others, upper === null ? undefined : lt(tasks.position, upper)))
    .orderBy(desc(tasks.position))
    .limit(1)
    .for('share');
  return { lower: above?.position ?? null, upper };
}
