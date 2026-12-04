// "Organizar coluna" from the column's ⋯: a modal (settings open as modals) where the person lists
// what goes on top, such as "Urgente > Revisar o código > Implementação Web > Teste", then
// Organizar puts the column's tasks in that order (POST /stages/:id/organize). Tasks keep their
// current order inside each group; those matching nothing go last. The order is remembered per
// board in this browser (organizeOrder.ts), so the next column starts from it.
import { URGENT_ORGANIZE_ENTRY, type StageResponse, type TaskTypeResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import {
  existingEntries,
  loadOrganizeOrder,
  moveOrganizeEntry,
  saveOrganizeOrder,
} from '../board/organizeOrder.js';
import { keys } from '../queries.js';
import { ChevronDown, Close } from './icons.js';
import { SearchPicker } from './SearchPicker.js';
import { useModal } from './useModal.js';

export function OrganizeColumnDialog({
  stage,
  types,
  onClose,
}: {
  stage: StageResponse;
  types: ReadonlyMap<string, TaskTypeResponse>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const pickerId = useId();
  const pickerLabelId = useId();
  const [order, setOrder] = useState<string[]>(() =>
    existingEntries(loadOrganizeOrder(stage.boardId), new Set(types.keys())),
  );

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

  const organize = useMutation({
    mutationFn: async () => {
      saveOrganizeOrder(stage.boardId, order);
      await api.organizeStage(stage.id, { order });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.boardTasks(stage.boardId) });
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
          <h2 className="modal__title" id={headingId}>
            {t('organizeColumn.heading', { stage: stage.name })}
          </h2>
        </div>
        <div className="modal__body">
          <p className="modal__text">{t('organizeColumn.explanation')}</p>
          <ol className="organize-list" aria-label={t('organizeColumn.orderLabel')}>
            {order.map((entry, index) => (
              <OrderEntry
                key={entry}
                name={nameOf(entry)}
                position={index + 1}
                isFirst={index === 0}
                isLast={index === order.length - 1}
                onMove={(step) => setOrder(moveOrganizeEntry(order, index, step))}
                onRemove={() => setOrder(order.filter((other) => other !== entry))}
              />
            ))}
          </ol>
          {order.length === 0 && <p className="modal__text">{t('organizeColumn.empty')}</p>}
          <div className="form-field">
            <span id={pickerLabelId}>{t('organizeColumn.add')}</span>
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
          <p className="modal__text">{t('organizeColumn.rest')}</p>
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

/** One row of the order: its place, its name, and buttons to move it up, down or out. */
function OrderEntry({
  name,
  position,
  isFirst,
  isLast,
  onMove,
  onRemove,
}: {
  name: string;
  position: number;
  isFirst: boolean;
  isLast: boolean;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="organize-entry">
      <span className="organize-entry__position" aria-hidden="true">
        {position}
      </span>
      <span className="organize-entry__name">{name}</span>
      <span className="organize-entry__actions">
        <button
          type="button"
          className="icon-button organize-entry__up"
          aria-label={t('organizeColumn.moveUp', { entry: name })}
          title={t('organizeColumn.moveUp', { entry: name })}
          disabled={isFirst}
          onClick={() => onMove(-1)}
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('organizeColumn.moveDown', { entry: name })}
          title={t('organizeColumn.moveDown', { entry: name })}
          disabled={isLast}
          onClick={() => onMove(1)}
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('organizeColumn.remove', { entry: name })}
          title={t('organizeColumn.remove', { entry: name })}
          onClick={onRemove}
        >
          <Close />
        </button>
      </span>
    </li>
  );
}
