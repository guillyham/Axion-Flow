// Organizar coluna: the order a board's columns are organized in, such as
// "Urgente > Revisar o código > Implementação Web > Teste". Since 2026-12-09 the server saves it for
// the board (`organizeOrder` of GET /boards/:id), shared by everyone; before, each browser kept its
// own, which `loadOrganizeOrder` still reads for a board that has none on the server yet.
import { arrayMove } from '@dnd-kit/sortable';
import { URGENT_ORGANIZE_ENTRY } from '@rr/shared';
import { readStorage } from '../browserStorage.js';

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
