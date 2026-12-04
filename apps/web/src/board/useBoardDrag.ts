// Dragging cards on the board with @dnd-kit (spec §27): within a column to reorder, across
// columns to change stage, by pointer or by keyboard (Space or Enter on a card's handle, the
// arrows, Space or Enter again; Esc puts it back). While dragging, the card is shown where it
// would land (`withDrop`). Letting go hands the move to `onDrop`, which talks to the server; the
// card stays where it was dropped until that answers, and goes back if the move was refused
// (at once when the column's rules refuse it, while their dialog asks what to do).
// Only the loaded cards (20 per column, columnTasks.ts) are drag targets, and the pointer finds
// its column first, then the card within it, so a move checks a column's cards, not the board's.
// Columns are dragged in the same context, by their header (pointer only; the keyboard moves a
// column from its ⋯ menu): the open columns shift to show where it would land, and letting go
// hands the column and the one it was dropped on to `onColumnDrop`.
import {
  closestCenter,
  closestCorners,
  KeyboardSensor,
  pointerWithin,
  rectIntersection,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type Collision,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import type { TaskResponse } from '@rr/shared';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardMoveTarget } from './useCardMoves.js';
import {
  columnDropStage,
  finalOrder,
  locate,
  placementFor,
  stageOfColumnSortId,
  withDrop,
  type Drop,
} from './dnd.js';
import type { ColumnDragData } from './useSortableColumn.js';

type TasksByStage = ReadonlyMap<string, readonly TaskResponse[]>;

/** Moves the task; resolves once the server has answered (either way). */
export type OnDrop = (task: TaskResponse, target: CardMoveTarget) => Promise<void>;

/** Moves the column `stageId` to where `overStageId` is. */
export type OnColumnDrop = (stageId: string, overStageId: string) => void;

const isColumnId = (id: UniqueIdentifier) => stageOfColumnSortId(id) !== null;

/** The column a card's sortable list belongs to (Column.tsx names each list by its stage). */
const listOf = (data: { current?: Record<string, unknown> | undefined }) =>
  (data.current as { sortable?: { containerId?: UniqueIdentifier } } | undefined)?.sortable
    ?.containerId;

/**
 * What the dragged card is over: with a pointer, the column under it first (a handful of
 * rectangles), then the card under it among that column's cards; else the column itself (so a
 * tall, empty column takes the card wherever the pointer is in it). With the keyboard (no
 * pointer), what the carried card overlaps most, else the closest card or column; corners alone
 * would keep a card in its own column, because a tall column's far corners count against it.
 */
const cardCollisions: CollisionDetection = (args) => {
  if (args.pointerCoordinates) {
    const columnContainers = args.droppableContainers.filter(
      (container) => columnDropStage(container.id) !== null,
    );
    const [column] = pointerWithin({ ...args, droppableContainers: columnContainers });
    if (column === undefined) return [];
    const stageId = columnDropStage(column.id);
    const cardContainers = args.droppableContainers.filter(
      (container) => typeof container.id === 'number' && listOf(container.data) === stageId,
    );
    const [card] = pointerWithin({ ...args, droppableContainers: cardContainers });
    return card === undefined ? [column] : [card];
  }
  const overlapping = rectIntersection(args);
  if (overlapping.length > 0) return overlapping;
  return closestCorners(args);
};

/**
 * A dragged column lands on the open column under the pointer; elsewhere (over the Backlog, a
 * done column, a gap), on the open column sideways nearest the pointer, so carrying a column
 * past the Backlog puts it first, and past the done columns puts it last.
 */
const columnCollisions: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  if (underPointer.length > 0) return underPointer;
  const pointer = args.pointerCoordinates;
  if (!pointer) return closestCenter(args);

  let nearest: Collision | null = null;
  for (const container of args.droppableContainers) {
    const rect = args.droppableRects.get(container.id);
    if (!rect) continue;
    const distance = Math.max(rect.left - pointer.x, 0, pointer.x - rect.right);
    if (nearest === null || distance < nearest.data!.value) {
      nearest = { id: container.id, data: { droppableContainer: container, value: distance } };
    }
  }
  return nearest ? [nearest] : [];
};

/** The group of a dragged or droppable column (useSortableColumn); undefined for cards. */
const groupOf = (data: { current?: Record<string, unknown> | undefined }) =>
  (data.current as Partial<ColumnDragData> | undefined)?.group;

/**
 * Cards only ever land among cards and columns' drop areas; a column only among the columns of
 * its group (open among open, done among done), so it can't be carried across the done columns.
 */
const collisionDetection: CollisionDetection = (args) => {
  if (!isColumnId(args.active.id)) {
    const droppableContainers = args.droppableContainers.filter(
      (container) => !isColumnId(container.id),
    );
    return cardCollisions({ ...args, droppableContainers });
  }
  const group = groupOf(args.active.data);
  const droppableContainers = args.droppableContainers.filter(
    (container) => isColumnId(container.id) && groupOf(container.data) === group,
  );
  return columnCollisions({ ...args, droppableContainers });
};

/** A few pixels of movement before a drag starts, so clicks on the card's links still work. */
const POINTER_DRAG_DISTANCE = 6;

export function useBoardDrag(
  tasksByStage: TasksByStage,
  onDrop: OnDrop,
  columns: { nameOf: (stageId: string) => string; onDrop: OnColumnDrop },
  /** Told when a drag starts and when it ends, either way (live reloads wait for the end). */
  onActiveChange: (isActive: boolean) => void,
) {
  const { t } = useTranslation();
  const [drop, setDrop] = useState<Drop | null>(null);
  const [draggedColumnId, setDraggedColumnId] = useState<string | null>(null);
  // What the last drag carried, kept after it ends: the overlay decides its drop animation then.
  const [lastDragWasColumn, setLastDragWasColumn] = useState(false);
  const shown = useMemo(() => withDrop(tasksByStage, drop), [tasksByStage, drop]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: POINTER_DRAG_DISTANCE } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const taskOf = (number: number) =>
    [...tasksByStage.values()].flat().find((task) => task.number === number);

  const onDragStart = ({ active }: DragStartEvent) => {
    onActiveChange(true);
    const stageId = stageOfColumnSortId(active.id);
    setLastDragWasColumn(stageId !== null);
    if (stageId !== null) {
      setDraggedColumnId(stageId);
      return;
    }
    const number = Number(active.id);
    const place = locate(number, tasksByStage);
    if (place) setDrop({ number, ...place });
  };

  // Across columns the card moves into the other column at once, so it shows where it will land;
  // within a column, the sortable list shifts the cards itself.
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || drop === null) return;
    const target = locate(over.id, shown);
    if (!target || target.stageId === drop.stageId) return;
    setDrop({ number: Number(active.id), ...target });
  };

  const onColumnDragEnd = ({ over }: DragEndEvent) => {
    const overStageId = over ? stageOfColumnSortId(over.id) : null;
    if (draggedColumnId !== null && overStageId !== null) {
      columns.onDrop(draggedColumnId, overStageId);
    }
    setDraggedColumnId(null);
  };

  const onDragEnd = (event: DragEndEvent) => {
    onActiveChange(false);
    if (draggedColumnId !== null) {
      onColumnDragEnd(event);
      return;
    }
    const { active, over } = event;
    const number = Number(active.id);
    const task = taskOf(number);
    if (!over || drop === null || !task) {
      setDrop(null);
      return;
    }
    const shownNumbers = (shown.get(drop.stageId) ?? []).map((item) => item.number);
    const order = finalOrder(shownNumbers, number, over.id);
    const orderNow = (tasksByStage.get(drop.stageId) ?? []).map((item) => item.number);
    const isUnchanged = task.stageId === drop.stageId && order.join() === orderNow.join();
    if (isUnchanged) {
      setDrop(null);
      return;
    }
    const index = order.indexOf(number);
    setDrop({ number, stageId: drop.stageId, index });
    const endDropPreview = () => setDrop(null);
    const target = {
      stageId: drop.stageId,
      placement: placementFor(order, number),
      index,
      endDropPreview,
    };
    void onDrop(task, target).finally(endDropPreview);
  };

  const draggedTask = drop ? (taskOf(drop.number) ?? null) : null;

  // What a screen reader hears while dragging, in pt-BR instead of the library's English: about
  // the task, or about the column when a column is dragged.
  type Moment = 'picked' | 'over' | 'outside' | 'dropped' | 'cancelled';
  const say = (moment: Moment, id: UniqueIdentifier) => {
    const stageId = stageOfColumnSortId(id);
    if (stageId !== null) return t(`dragColumn.${moment}`, { stage: columns.nameOf(stageId) });
    return t(`drag.${moment}`, { task: `#${id}` });
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => say('picked', active.id),
    onDragOver: ({ active, over }) => say(over ? 'over' : 'outside', active.id),
    onDragEnd: ({ active, over }) => say(over ? 'dropped' : 'cancelled', active.id),
    onDragCancel: ({ active }) => say('cancelled', active.id),
  };

  return {
    shown,
    draggedTask,
    draggedColumnId,
    /**
     * For the DragOverlay: a dropped column shows in its new place at once. With the library's
     * drop animation the header copy could stay on screen after the reorder, invisible, and catch
     * the next press on a header (seen in board-columns.spec.ts).
     */
    dropAnimation: lastDragWasColumn ? null : undefined,
    context: {
      sensors,
      collisionDetection,
      onDragStart,
      onDragOver,
      onDragEnd,
      onDragCancel: () => {
        onActiveChange(false);
        setDrop(null);
        setDraggedColumnId(null);
      },
      accessibility: {
        announcements,
        screenReaderInstructions: { draggable: t('drag.instructions') },
      },
    },
  };
}
