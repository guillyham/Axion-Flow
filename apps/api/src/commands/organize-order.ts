// The board order Organizar coluna keeps (owner request 2026-12-09), such as
// "Urgente > Revisar o código > Implementação Web > Teste": the board shares it, the dialog opens
// with it, and the automatic columns put entering tasks in it (organized-entry.ts). Stored as one
// row per entry in `board_organize_order`, read and written here as `urgent` and task type ids.
import { boardOrganizeOrder, type Db, type Tx } from '@rr/db';
import { URGENT_ORGANIZE_ENTRY } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { Emit } from './bus.js';

/** First to last: `urgent` and task type ids. */
export type OrganizeOrder = string[];

/** The board's order, first to last; empty until someone organizes one of its columns. */
export async function readOrganizeOrder(db: Db | Tx, boardId: string): Promise<OrganizeOrder> {
  const rows = await db
    .select({ isUrgent: boardOrganizeOrder.isUrgent, taskTypeId: boardOrganizeOrder.taskTypeId })
    .from(boardOrganizeOrder)
    .where(eq(boardOrganizeOrder.boardId, boardId))
    .orderBy(asc(boardOrganizeOrder.place));
  return rows.map((row) => (row.isUrgent ? URGENT_ORGANIZE_ENTRY : row.taskTypeId!));
}

/**
 * Replaces the board's order with `order` and emits `board.organize_order_set`, when it is not the
 * order already saved; the same order again writes nothing. The caller holds the board and checked
 * that the types exist.
 */
export async function saveOrganizeOrder(
  tx: Tx,
  emit: Emit,
  save: { boardId: string; companyId: string; order: OrganizeOrder; setBy: string; now: Date },
): Promise<void> {
  const before = await readOrganizeOrder(tx, save.boardId);
  if (before.join() === save.order.join()) return;

  await tx.delete(boardOrganizeOrder).where(eq(boardOrganizeOrder.boardId, save.boardId));
  if (save.order.length > 0) {
    await tx.insert(boardOrganizeOrder).values(
      save.order.map((entry, index) => ({
        boardId: save.boardId,
        companyId: save.companyId,
        place: index + 1,
        isUrgent: entry === URGENT_ORGANIZE_ENTRY,
        taskTypeId: entry === URGENT_ORGANIZE_ENTRY ? null : entry,
        setBy: save.setBy,
        setAt: save.now,
      })),
    );
  }
  emit({
    type: 'board.organize_order_set',
    entityType: 'board',
    entityId: save.boardId,
    payload: { before, after: save.order },
  });
}
