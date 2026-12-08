// Organizar coluna: the order a person keeps for a board's columns, such as
// "Urgente > Revisar o código > Implementação Web > Teste". It is the person's own way of working,
// so this browser keeps it, one per board; the server only applies it (POST /stages/:id/organize).
import { arrayMove } from '@dnd-kit/sortable';
import { URGENT_ORGANIZE_ENTRY } from '@rr/shared';
import { readStorage, writeStorage } from '../browserStorage.js';

/** First to last: `urgent` and task type ids. */
export type OrganizeOrder = readonly string[];

/** A new order starts with the urgent tasks on top. */
export const DEFAULT_ORGANIZE_ORDER: OrganizeOrder = [URGENT_ORGANIZE_ENTRY];

function storageKey(boardId: string): string {
  return `rr.organizeOrder.${boardId}`;
}

/** The board's saved order, or the default when there is none or it cannot be read. */
export function loadOrganizeOrder(boardId: string): OrganizeOrder {
  try {
    const stored: unknown = JSON.parse(readStorage(storageKey(boardId)) ?? 'null');
    const isOrder =
      Array.isArray(stored) &&
      stored.length > 0 &&
      stored.every((entry) => typeof entry === 'string');
    return isOrder ? stored : DEFAULT_ORGANIZE_ORDER;
  } catch {
    return DEFAULT_ORGANIZE_ORDER;
  }
}

export function saveOrganizeOrder(boardId: string, order: OrganizeOrder): void {
  writeStorage(storageKey(boardId), JSON.stringify(order));
}

/**
 * The order the dialog opens with, so the person only has to put it in place: the board's saved
 * order first (it serves every column of the board, so a type no card here has stays), then the
 * types found on the column's cards that it lacks, in the order the cards show them. Types removed
 * since the order was saved, and cards without a type, add nothing. Urgent comes from the saved
 * order (or the default): a person who took it out keeps it out.
 */
export function prefilledOrder({
  saved,
  typeIds,
  columnTypeIds,
}: {
  saved: OrganizeOrder;
  /** The task types that exist. */
  typeIds: ReadonlySet<string>;
  /** The type of each card in the column, top to bottom. */
  columnTypeIds: readonly (string | null)[];
}): string[] {
  const order = existingEntries(saved, typeIds);
  for (const typeId of columnTypeIds) {
    if (typeId === null || !typeIds.has(typeId) || order.includes(typeId)) continue;
    order.push(typeId);
  }
  return order;
}

/** The order with `moved` dragged onto `target`'s place; the entries between shift by one. */
export function reorderOrganizeEntry(
  order: OrganizeOrder,
  moved: string,
  target: string,
): string[] {
  const from = order.indexOf(moved);
  const to = order.indexOf(target);
  if (from === -1 || to === -1) return [...order];
  return arrayMove([...order], from, to);
}

/** The entries whose type still exists: a type removed since the order was saved is left out. */
export function existingEntries(order: OrganizeOrder, typeIds: ReadonlySet<string>): string[] {
  return order.filter((entry) => entry === URGENT_ORGANIZE_ENTRY || typeIds.has(entry));
}
