// A column as a sortable item of the board's open columns (spec §27): a pointer press on its
// header, outside the header's buttons, picks the whole column up. There is no keyboard drag:
// the column's ⋯ menu moves it left or right instead, since Space and Enter on the header's own
// buttons must keep doing what they say.
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CSSProperties, PointerEvent } from 'react';
import type { ColumnGroup } from './columnOrder.js';
import { columnSortId } from './dnd.js';

/** What a column spreads on itself and on its header to be draggable. */
export type ColumnDrag = {
  setNodeRef: (element: HTMLElement | null) => void;
  style: CSSProperties;
  isDragging: boolean;
  /** For the header; empty when the column cannot be dragged. */
  headerProps: { onPointerDown?: (event: PointerEvent<HTMLElement>) => void };
};

const CONTROLS = 'button, input, a, label, [role="menu"]';

/** What a column drag carries: its group, so it lands only among columns of the same group. */
export type ColumnDragData = { group: ColumnGroup };

export function useSortableColumn(
  stageId: string,
  group: ColumnGroup,
  canDrag: boolean,
): ColumnDrag {
  // Both halves spelled out: a plain `disabled: true` only stops the dragging, and the Backlog
  // would still take a dropped column.
  const data: ColumnDragData = { group };
  const sortable = useSortable({
    id: columnSortId(stageId),
    data,
    disabled: { draggable: !canDrag, droppable: !canDrag },
  });
  const startDrag = sortable.listeners?.onPointerDown as
    ((event: PointerEvent<HTMLElement>) => void) | undefined;

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest(CONTROLS)) return;
    startDrag?.(event);
  };

  return {
    setNodeRef: sortable.setNodeRef,
    style: {
      transform: CSS.Translate.toString(sortable.transform),
      transition: sortable.transition,
    },
    isDragging: sortable.isDragging,
    headerProps: canDrag ? { onPointerDown } : {},
  };
}
