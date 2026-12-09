// What follows the pointer while something on the board is dragged: a card's number and title,
// or a column's name and count (useBoardDrag.ts decides which).
import { DragOverlay, type DropAnimation } from '@dnd-kit/core';
import type { StageResponse, TaskCardResponse } from '@rr/shared';

export function BoardDragOverlay({
  draggedTask,
  draggedColumn,
  columnCount,
  dropAnimation,
}: {
  draggedTask: TaskCardResponse | null;
  draggedColumn: StageResponse | undefined;
  columnCount: (stageId: string) => number | null;
  dropAnimation: DropAnimation | null | undefined;
}) {
  return (
    <DragOverlay dropAnimation={dropAnimation}>
      {draggedTask && (
        <div className="card drag-preview">
          <span className="card__number">#{draggedTask.number}</span> {draggedTask.title}
        </div>
      )}
      {draggedColumn && (
        <div className="column-drag-preview">
          <span className="column__title">{draggedColumn.name}</span>
          <span className="column__count">{columnCount(draggedColumn.id) ?? ''}</span>
        </div>
      )}
    </DragOverlay>
  );
}
