// One card (or Backlog row) as a sortable item of its column. The pointer drags the whole card;
// the keyboard only from the card's handle button, so Enter on the title link still opens the
// task instead of picking the card up. The handle keeps its identity between pointer moves, so
// a card's memoised content (TaskCard.tsx) does not draw again while something is dragged.
//
// A card the person may not edit is not picked up at all: moving a task, to another column or
// another place in its own, starts by asking Editar tarefas of that task (`moveTask` in
// apps/api/src/commands/tasks.ts), which is what the server answered with `canEdit`. The rest it
// asks (membership, requirements, reopening) depends on where the card goes, so those drags start
// and a refusal puts the card back. Other cards still go around it.
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core';
import type { TaskCardResponse } from '@rr/shared';
import { useMemo, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

/** The keyboard handle: `ref`, ARIA attributes (role, tab stop, instructions) and its label. */
export type TaskHandle = DraggableAttributes & {
  ref: (element: HTMLElement | null) => void;
  'aria-label': string;
};

/** What a card spreads on itself and on its handle to be draggable. */
export type TaskDrag = {
  setNodeRef: (element: HTMLElement | null) => void;
  style: CSSProperties;
  /** Undefined for a card the person may not move. */
  listeners: DraggableSyntheticListeners;
  /** Null for a card the person may not move. */
  handle: TaskHandle | null;
  isDragging: boolean;
};

export function useSortableTask({
  number,
  canEdit,
}: Pick<TaskCardResponse, 'number' | 'canEdit'>): TaskDrag {
  const { t } = useTranslation();
  const sortable = useSortable({
    id: number,
    attributes: { roleDescription: t('drag.roleDescription') },
    disabled: { draggable: !canEdit, droppable: false },
  });
  const label = t('drag.handle', { number });
  const { attributes, setActivatorNodeRef } = sortable;
  const handle = useMemo(
    () => (canEdit ? { ...attributes, ref: setActivatorNodeRef, 'aria-label': label } : null),
    [canEdit, attributes, setActivatorNodeRef, label],
  );
  return {
    setNodeRef: sortable.setNodeRef,
    style: {
      transform: CSS.Translate.toString(sortable.transform),
      transition: sortable.transition,
    },
    listeners: sortable.listeners,
    handle,
    isDragging: sortable.isDragging,
  };
}
