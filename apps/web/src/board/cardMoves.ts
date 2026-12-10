// The changes a dropped card makes to the board's loaded columns and counts, before the server
// answers (useCardMoves.ts). Each returns the same object when nothing changed, so a column the
// move does not touch keeps its list and does not draw again.
import type { TaskCardResponse } from '@rr/shared';
import type { ColumnTasks } from './columnTasks.js';

export function withoutTask(column: ColumnTasks, taskId: string): ColumnTasks {
  if (!column.items.some((item) => item.id === taskId)) return column;
  return { ...column, items: column.items.filter((item) => item.id !== taskId) };
}

/**
 * The column with the task at `index` of its loaded cards. Past the last one loaded, it lands
 * right after it: the server is told to put it after that card (dnd.ts, `placementFor`), so the
 * cards not loaded yet stay below it.
 */
export function withTaskAt(
  column: ColumnTasks,
  task: TaskCardResponse,
  index: number,
): ColumnTasks {
  const items = withoutTask(column, task.id).items.slice();
  items.splice(Math.min(index, items.length), 0, task);
  return { ...column, items };
}

export function withTaskReplaced(column: ColumnTasks, task: TaskCardResponse): ColumnTasks {
  const index = column.items.findIndex((item) => item.id === task.id);
  if (index === -1) return column;
  const items = column.items.slice();
  items[index] = task;
  return { ...column, items };
}

/**
 * The column with the server's answer where its position puts it among the loaded cards: an
 * automatic column (Organizar coluna) places an entering task by the board's order, not where it
 * was dropped. Positions compare byte by byte, as the server orders them.
 */
export function withTaskInPlace(column: ColumnTasks, task: TaskCardResponse): ColumnTasks {
  const items = withoutTask(column, task.id).items.slice();
  const below = items.findIndex((item) => item.position > task.position);
  items.splice(below === -1 ? items.length : below, 0, task);
  return { ...column, items };
}

/** One task fewer in `fromStageId`, one more in `toStageId`. */
export function withCountMoved(
  counts: ReadonlyMap<string, number>,
  fromStageId: string,
  toStageId: string,
): ReadonlyMap<string, number> {
  if (fromStageId === toStageId) return counts;
  const next = new Map(counts);
  next.set(fromStageId, Math.max(0, (counts.get(fromStageId) ?? 0) - 1));
  next.set(toStageId, (counts.get(toStageId) ?? 0) + 1);
  return next;
}
