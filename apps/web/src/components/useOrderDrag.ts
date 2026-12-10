// Dragging the rows of a list a person puts in order (Organizar coluna, Motivos de justificativa):
// the pointer and keyboard sensors, and what a screen reader says in pt-BR instead of the
// library's English, with the place the row would take. Spread the result on a DndContext.
import {
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { useTranslation } from 'react-i18next';

/** How far the pointer moves before a row is picked up: a click on its buttons stays a click. */
const POINTER_DRAG_DISTANCE = 4;

/**
 * `order` holds the rows' ids as they stand and `nameOf` gives each one's name; `onReorder` gets
 * the dragged row and the one it was dropped on.
 */
export function useOrderDrag(
  order: readonly string[],
  nameOf: (entry: string) => string,
  onReorder: (moved: string, target: string) => void,
) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: POINTER_DRAG_DISTANCE } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const say = (
    moment: 'picked' | 'over' | 'dropped' | 'cancelled',
    active: UniqueIdentifier,
    place: UniqueIdentifier = active,
  ) =>
    t(`orderDrag.${moment}`, {
      entry: nameOf(String(active)),
      position: order.indexOf(String(place)) + 1,
      count: order.length,
    });
  const announcements: Announcements = {
    onDragStart: ({ active }) => say('picked', active.id),
    onDragOver: ({ active, over }) => say('over', active.id, over?.id),
    onDragEnd: ({ active, over }) => say(over ? 'dropped' : 'cancelled', active.id, over?.id),
    onDragCancel: ({ active }) => say('cancelled', active.id),
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    onReorder(String(active.id), String(over.id));
  };
  return {
    sensors,
    collisionDetection: closestCenter,
    onDragEnd,
    accessibility: {
      announcements,
      screenReaderInstructions: { draggable: t('orderDrag.instructions') },
    },
  };
}
