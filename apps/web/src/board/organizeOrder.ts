// Organizar coluna: the order a person keeps for a board's columns, such as
// "Urgente > Revisar o código > Implementação Web > Teste". It is the person's own way of working,
// so this browser keeps it, one per board; the server only applies it (POST /stages/:id/organize).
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

/** The order with the entry at `index` swapped with its neighbour above (-1) or below (+1). */
export function moveOrganizeEntry(order: OrganizeOrder, index: number, step: -1 | 1): string[] {
  const target = index + step;
  const moved = [...order];
  if (target < 0 || target >= order.length) return moved;
  [moved[index], moved[target]] = [moved[target]!, moved[index]!];
  return moved;
}

/** The entries whose type still exists: a type removed since the order was saved is left out. */
export function existingEntries(order: OrganizeOrder, typeIds: ReadonlySet<string>): string[] {
  return order.filter((entry) => entry === URGENT_ORGANIZE_ENTRY || typeIds.has(entry));
}
