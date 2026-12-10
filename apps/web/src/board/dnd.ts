// The arithmetic of dragging cards on the board (spec §27), apart from the drag library so it can
// be tested alone. While a card is dragged, the board shows it where it would land (a `Drop`);
// letting go sends the move with the card's new neighbour as `after` or `before`
// (`POST /tasks/:number/move`), because the server, not the browser, computes positions.
import type { UniqueIdentifier } from '@dnd-kit/core';
import type { MoveTaskBody, TaskCardResponse } from '@rr/shared';

/** Where the dragged card is shown: in `stageId`, at `index` of that column's list. */
export type Drop = { number: number; stageId: string; index: number };

/** A place the drag can end: a card (its task number) or a column (`columnDropId`). */
export type DropTarget = number | string;

/** The drop target of a whole column, for an empty column or the space under its last card. */
export function columnDropId(stageId: string): string {
  return `stage:${stageId}`;
}

/** The stage a column drop target stands for; null for anything else. */
export function columnDropStage(id: UniqueIdentifier): string | null {
  if (typeof id !== 'string' || !id.startsWith('stage:')) return null;
  return id.slice('stage:'.length);
}

/**
 * The drag id of a column itself, picked up by its header to reorder the columns (columnOrder.ts).
 * Cards and columns share the board's one drag context, so the prefix tells the two drags apart.
 */
export function columnSortId(stageId: string): string {
  return `column:${stageId}`;
}

/** The stage a column drag id stands for; null for a card or a column drop target. */
export function stageOfColumnSortId(id: number | string): string | null {
  if (typeof id !== 'string' || !id.startsWith('column:')) return null;
  return id.slice('column:'.length);
}

/** Which column and index a drop target stands for; a column means its end. */
export function locate(
  target: DropTarget,
  tasksByStage: ReadonlyMap<string, readonly TaskCardResponse[]>,
): { stageId: string; index: number } | null {
  if (typeof target === 'string') {
    const stageId = columnDropStage(target);
    if (stageId === null) return null;
    return { stageId, index: tasksByStage.get(stageId)?.length ?? 0 };
  }
  for (const [stageId, tasks] of tasksByStage) {
    const index = tasks.findIndex((task) => task.number === target);
    if (index !== -1) return { stageId, index };
  }
  return null;
}

/**
 * The board with the dragged card taken out of its column and shown at its drop place. Only the
 * card's column and the one it is over get new lists; every other column keeps its own, so a
 * drag draws two columns again, not the board.
 */
export function withDrop(
  tasksByStage: ReadonlyMap<string, readonly TaskCardResponse[]>,
  drop: Drop | null,
): ReadonlyMap<string, readonly TaskCardResponse[]> {
  if (drop === null) return tasksByStage;
  const from = locate(drop.number, tasksByStage);
  if (from === null) return tasksByStage;
  const dragged = tasksByStage.get(from.stageId)![from.index]!;
  const shown = new Map(tasksByStage);
  shown.set(
    from.stageId,
    tasksByStage.get(from.stageId)!.filter((task) => task.number !== drop.number),
  );
  const target = [...(shown.get(drop.stageId) ?? [])];
  target.splice(drop.index, 0, { ...dragged, stageId: drop.stageId });
  shown.set(drop.stageId, target);
  return shown;
}

/**
 * The column's order once the card is let go over `target`: on another card of the column, the
 * card takes that card's place (the others shift, as they did on screen); on the column itself
 * the order stays as shown.
 */
export function finalOrder(numbers: readonly number[], dragged: number, target: DropTarget) {
  const from = numbers.indexOf(dragged);
  const to = typeof target === 'number' ? numbers.indexOf(target) : -1;
  if (from === -1 || to === -1 || from === to) return [...numbers];
  const order = numbers.filter((number) => number !== dragged);
  order.splice(to, 0, dragged);
  return order;
}

/** The neighbour to send with the move: right after the card above, or before the one below. */
export function placementFor(
  order: readonly number[],
  number: number,
): Pick<MoveTaskBody, 'after' | 'before'> {
  const index = order.indexOf(number);
  const above = order[index - 1];
  if (above !== undefined) return { after: above };
  const below = order[index + 1];
  if (below !== undefined) return { before: below };
  return {};
}
