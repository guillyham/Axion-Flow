// The arithmetic of moving and removing the board's columns (spec §27, "Criar e editar etapas"),
// apart from the UI so it can be tested alone. The Backlog stays first and the done columns stay
// last, so a column moves only within its group: the open columns among themselves, the done
// columns among themselves. The server refuses anything else too (`assertKeepsDoneLast` in
// apps/api/src/commands/boards.ts). A move is sent as
// the column's new neighbour (`PATCH /stages/:id` with `after` or `before`): the server computes
// positions, not the browser.
import type { BoardStageResponse, StageResponse } from '@rr/shared';
import { isDoneStage } from './doneColumns.js';

/** Where a moved column goes: right after or right before another column of the board. */
export type ColumnPlacement = { after: string } | { before: string };

export type SideDirection = 'left' | 'right';

/**
 * `fixed`: the Backlog, which never moves (it can be renamed or removed); `open` and `done`
 * columns move within their group.
 */
export type ColumnGroup = 'fixed' | 'open' | 'done';

export function columnGroup(stage: StageResponse): ColumnGroup {
  if (stage.isFixed) return 'fixed';
  return isDoneStage(stage) ? 'done' : 'open';
}

/** Whether two columns may trade places: both movable, in the same group. */
function inSameGroup(stage: StageResponse, other: StageResponse): boolean {
  const group = columnGroup(stage);
  return group !== 'fixed' && group === columnGroup(other);
}

/**
 * "Mover para a esquerda / direita": the column goes before its left neighbour or after its
 * right one. Null when that neighbour is in another group (the Backlog, or the done columns
 * for an open one) or the board's edge.
 */
export function sideMovePlacement(
  stages: readonly StageResponse[],
  stageId: string,
  direction: SideDirection,
): ColumnPlacement | null {
  const index = stages.findIndex((stage) => stage.id === stageId);
  if (index < 0) return null;

  const neighbour = stages[direction === 'left' ? index - 1 : index + 1];
  if (!neighbour || !inSameGroup(stages[index]!, neighbour)) return null;
  return direction === 'left' ? { before: neighbour.id } : { after: neighbour.id };
}

/**
 * A column dropped on another one takes its place: after it when dragged rightwards, before it
 * when dragged leftwards. Null for a drop that changes nothing or would leave the column's group.
 */
export function dropPlacement(
  stages: readonly StageResponse[],
  stageId: string,
  overStageId: string,
): ColumnPlacement | null {
  if (stageId === overStageId) return null;
  const from = stages.findIndex((stage) => stage.id === stageId);
  const to = stages.findIndex((stage) => stage.id === overStageId);
  if (from < 0 || to < 0) return null;
  if (!inSameGroup(stages[from]!, stages[to]!)) return null;
  return to > from ? { after: overStageId } : { before: overStageId };
}

/** The board's columns in the order a move leaves them, shown while the server answers. */
export function withColumnMoved<Stage extends StageResponse>(
  stages: readonly Stage[],
  stageId: string,
  placement: ColumnPlacement,
): Stage[] {
  const moved = stages.find((stage) => stage.id === stageId);
  const neighbourId = 'after' in placement ? placement.after : placement.before;
  const others = stages.filter((stage) => stage.id !== stageId);
  const neighbourIndex = others.findIndex((stage) => stage.id === neighbourId);
  if (!moved || neighbourIndex < 0) return [...stages];

  const insertAt = 'after' in placement ? neighbourIndex + 1 : neighbourIndex;
  return [...others.slice(0, insertAt), moved, ...others.slice(insertAt)];
}

/**
 * Whether "Apagar coluna" can be offered, the Backlog included (owner, 2026-12-03): disabled with
 * its reason while the column holds any task, delivered ones included (`has_tasks`, the server's
 * 409), for the board's last done column (`last_done`: delivering needs one) and for its last
 * open column (`last_open`: new tasks land in one; both the server's 422); `allowed` otherwise.
 * A column the server said nothing about counts as holding tasks.
 */
export type ColumnDeletion = 'allowed' | 'has_tasks' | 'last_done' | 'last_open';

export function columnDeletion(
  stages: readonly StageResponse[],
  stage: BoardStageResponse,
): ColumnDeletion {
  if (stage.hasTasks !== false) return 'has_tasks';
  const others = stages.filter((other) => other.id !== stage.id);
  const isDone = isDoneStage(stage);
  if (isDone && !others.some(isDoneStage)) return 'last_done';
  if (!isDone && others.every(isDoneStage)) return 'last_open';
  return 'allowed';
}
