// "Organizar coluna" from the column's ⋯: a modal (settings open as modals) where the person sets
// what goes on top, such as "Urgente > Revisar o código > Implementação Web > Teste", then
// Organizar puts the column's tasks in that order (POST /stages/:id/organize). Tasks keep their
// current order inside each group; those matching nothing go last. The server saves the order for
// the board, shared by everyone, so the next column starts from it.
//
// "Automático" in the header (owner request 2026-12-09) only automates the click: with it on,
// every task that enters the column afterwards goes straight to its place in the order. It and the
// order take effect when Organizar is clicked; Cancelar leaves both as they were.
//
// The list opens already holding the types of the column's cards (prefilledOrder), so the person
// only drags them into place: the pointer grabs a row anywhere, the keyboard picks it up from its
// handle (Space, arrows, Space), as on the board. "Adicionar à ordem" stays for types the loaded
// cards do not show: a long column loads its cards a page at a time.
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  URGENT_ORGANIZE_ENTRY,
  type StageResponse,
  type TaskResponse,
  type TaskTypeResponse,
} from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { loadOrganizeOrder, prefilledOrder, reorderOrganizeEntry } from '../board/organizeOrder.js';
import { keys } from '../queries.js';
import { Close, Grip } from './icons.js';
import { HelpTip } from './HelpTip.js';
import { SearchPicker } from './SearchPicker.js';
import { Toggle } from './Toggle.js';
import { useModal } from './useModal.js';

/** How far the pointer moves before a row is picked up: a click on its ✕ stays a click. */
const POINTER_DRAG_DISTANCE = 4;

export function OrganizeColumnDialog({
  stage,
  boardOrder,
  types,
  tasks,
  onClose,
}: {
  stage: StageResponse;
  /** The board's order saved on the server; empty until someone organizes one of its columns. */
  boardOrder: readonly string[];
  types: ReadonlyMap<string, TaskTypeResponse>;
  /** The column's loaded cards, top to bottom: their types fill the list. */
  tasks: readonly Pick<TaskResponse, 'typeId'>[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const pickerId = useId();
  const pickerLabelId = useId();
  const [order, setOrder] = useState<string[]>(() =>
    prefilledOrder({
      // A board organized before the order moved to the server has it only in this browser.
      saved: boardOrder.length > 0 ? boardOrder : loadOrganizeOrder(stage.boardId),
      typeIds: new Set(types.keys()),
      columnTypeIds: tasks.map((task) => task.typeId),
    }),
  );
  const [isAutomatic, setIsAutomatic] = useState(stage.isOrganizedAutomatically);
  // The drag's live region goes inside the dialog: a modal dialog hides the rest of the page from
  // screen readers, so announcements made outside it would not be heard.
  const [liveRegionHost, setLiveRegionHost] = useState<HTMLElement | null>(null);

  const nameOf = (entry: string) =>
    entry === URGENT_ORGANIZE_ENTRY ? t('organizeColumn.urgent') : (types.get(entry)?.name ?? '');
  // What can still be added: urgent, when it was taken out, and the visible types not listed.
  const addable = [
    ...(order.includes(URGENT_ORGANIZE_ENTRY)
      ? []
      : [{ id: URGENT_ORGANIZE_ENTRY, name: t('organizeColumn.urgent') }]),
    ...[...types.values()]
      .filter((type) => !type.isHidden && !order.includes(type.id))
      .map((type) => ({ id: type.id, name: type.name })),
  ];

  const drag = useOrderDrag(order, nameOf, (moved, target) =>
    setOrder(reorderOrganizeEntry(order, moved, target)),
  );

  const organize = useMutation({
    mutationFn: () => api.organizeStage(stage.id, { order, isOrganizedAutomatically: isAutomatic }),
    onSuccess: async () => {
      // The board itself holds the order and the switch; its tasks, the new places.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.board(stage.boardId), exact: true }),
        queryClient.invalidateQueries({ queryKey: keys.boardTasks(stage.boardId) }),
      ]);
      onClose();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (order.length === 0 || organize.isPending) return;
    organize.mutate();
  };

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <form className="modal__form" onSubmit={submit}>
        <div className="modal__header">
          <div className="organize-heading">
            <h2 className="modal__title" id={headingId}>
              {t('organizeColumn.heading', { stage: stage.name })}
            </h2>
            <HelpTip
              field={t('organizeColumn.orderLabel')}
              text={t('organizeColumn.explanation')}
            />
          </div>
          <div className="organize-automatic">
            <Toggle checked={isAutomatic} onChange={setIsAutomatic}>
              {t('organizeColumn.automatic')}
            </Toggle>
            <HelpTip
              field={t('organizeColumn.automatic')}
              text={t('organizeColumn.automaticHelp')}
            />
          </div>
        </div>
        <div className="modal__body">
          <DndContext
            {...drag}
            accessibility={{ ...drag.accessibility, container: liveRegionHost ?? undefined }}
          >
            <SortableContext items={order} strategy={verticalListSortingStrategy}>
              <ol className="organize-list" aria-label={t('organizeColumn.orderLabel')}>
                {order.map((entry, index) => (
                  <OrderEntry
                    key={entry}
                    entry={entry}
                    name={nameOf(entry)}
                    position={index + 1}
                    onRemove={() => setOrder(order.filter((other) => other !== entry))}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
          <div ref={setLiveRegionHost} />
          {order.length === 0 && <p className="modal__text">{t('organizeColumn.empty')}</p>}
          <div className="form-field">
            <span className="organize-add-label">
              <span id={pickerLabelId}>{t('organizeColumn.add')}</span>
              <HelpTip field={t('organizeColumn.add')} text={t('organizeColumn.rest')} />
            </span>
            <SearchPicker
              id={pickerId}
              labelId={pickerLabelId}
              label={t('organizeColumn.add')}
              sections={[{ heading: null, options: addable }]}
              chosenId={null}
              placeholder={t('organizeColumn.pickType')}
              searchPlaceholder={t('picker.search')}
              onPick={(entry) => setOrder([...order, entry])}
            />
          </div>
          {organize.isError && (
            <p className="error-text" role="alert">
              {t('organizeColumn.failed')}
            </p>
          )}
        </div>
        <div className="modal__footer">
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button
            type="submit"
            className="button"
            disabled={organize.isPending || order.length === 0}
          >
            {t('organizeColumn.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/**
 * The sensors and screen-reader words for dragging the order's rows, in pt-BR instead of the
 * library's English, saying the place the row would take; `onReorder` gets the dragged entry and
 * the one it was dropped on.
 */
function useOrderDrag(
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
    t(`organizeColumn.${moment}`, {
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
      screenReaderInstructions: { draggable: t('organizeColumn.instructions') },
    },
  };
}

/**
 * One row of the order: its handle, its place, its name and a button to take it out. The pointer
 * drags the whole row; the keyboard only from the handle, so Enter on ✕ still removes it.
 */
function OrderEntry({
  entry,
  name,
  position,
  onRemove,
}: {
  entry: string;
  name: string;
  position: number;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const sortable = useSortable({
    id: entry,
    attributes: { roleDescription: t('organizeColumn.roleDescription') },
  });
  const className = sortable.isDragging
    ? 'organize-entry organize-entry--dragging'
    : 'organize-entry';
  return (
    <li
      ref={sortable.setNodeRef}
      className={className}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      {...sortable.listeners}
    >
      <button
        type="button"
        className="organize-entry__handle"
        ref={sortable.setActivatorNodeRef}
        {...sortable.attributes}
        aria-label={t('organizeColumn.drag', { entry: name })}
        title={t('organizeColumn.dragTitle')}
      >
        <Grip />
      </button>
      <span className="organize-entry__position" aria-hidden="true">
        {position}
      </span>
      <span className="organize-entry__name">{name}</span>
      <button
        type="button"
        className="icon-button organize-entry__remove"
        aria-label={t('organizeColumn.remove', { entry: name })}
        title={t('organizeColumn.remove', { entry: name })}
        onClick={onRemove}
      >
        <Close />
      </button>
    </li>
  );
}
