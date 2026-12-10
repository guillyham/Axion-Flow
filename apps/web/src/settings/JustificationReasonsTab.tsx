// Configurações › Motivos de justificativa: the reasons people pick from in Eu › Ajustar ›
// Justificar o dia, in the order they are offered; the grip drags one to another place. "Outro" is
// always offered after them, so it is not part of the list. Renaming or archiving a reason leaves
// the days already justified with it as they are.
import { DndContext } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  isOtherReason,
  JUSTIFICATION_REASON_MAX,
  type JustificationReasonResponse,
} from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Grip } from '../components/icons.js';
import { useOrderDrag } from '../components/useOrderDrag.js';
import { allJustificationReasonsQuery, keys } from '../queries.js';
import { changesFrom, hasChanges } from './changes.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';
import { SettingsRow, type RowDrag } from './SettingsRow.js';
import { orderErrorText, useReasonOrder } from './useReasonOrder.js';
import { useListSave } from './useListSave.js';

const REFRESH: readonly QueryFilters[] = [{ queryKey: keys.justificationReasons }];

export function JustificationReasonsTab() {
  const { t } = useTranslation();
  const reasons = useQuery(allJustificationReasonsQuery);
  const { activeIds, moveReason, error: orderError } = useReasonOrder(reasons.data ?? []);
  const nameOf = (id: string) => reasons.data?.find((reason) => reason.id === id)?.name ?? '';
  const drag = useOrderDrag(activeIds, nameOf, moveReason);
  // The drag's live region goes inside the panel: an open modal hides the rest of the page from
  // screen readers, so announcements made outside it would not be heard.
  const [liveRegionHost, setLiveRegionHost] = useState<HTMLElement | null>(null);

  return (
    <>
      <DndContext
        {...drag}
        accessibility={{ ...drag.accessibility, container: liveRegionHost ?? undefined }}
      >
        <SortableContext items={activeIds} strategy={verticalListSortingStrategy}>
          <SettingsList
            title={t('settings.tabs.justificationReasons')}
            hint={t('settings.justificationReasons.hint')}
            archiveHint={t('settings.justificationReasons.archiveHint')}
            addForm={<NewReasonForm />}
            items={reasons.data}
            loadError={reasons.error}
            isArchived={(reason) => reason.isArchived}
            searchText={(reason) => [reason.name]}
            emptyText={t('settings.justificationReasons.empty')}
            renderRow={(reason) =>
              reason.isArchived ? (
                <ReasonRow key={reason.id} reason={reason} />
              ) : (
                <SortableReasonRow key={reason.id} reason={reason} />
              )
            }
          />
        </SortableContext>
      </DndContext>
      <div ref={setLiveRegionHost} />
      {orderError && (
        <p className="error-text" role="alert">
          {orderErrorText(t, orderError)}
        </p>
      )}
    </>
  );
}

/** An active reason: its place in the order is its own to change, by the grip. */
function SortableReasonRow({ reason }: { reason: JustificationReasonResponse }) {
  const { t } = useTranslation();
  const sortable = useSortable({
    id: reason.id,
    attributes: { roleDescription: t('orderDrag.roleDescription') },
  });
  const drag: RowDrag = {
    rowRef: sortable.setNodeRef,
    style: {
      transform: CSS.Translate.toString(sortable.transform),
      transition: sortable.transition,
    },
    isDragging: sortable.isDragging,
    handle: (
      <button
        type="button"
        className="settings-row__handle"
        ref={sortable.setActivatorNodeRef}
        {...sortable.attributes}
        {...sortable.listeners}
        aria-label={t('orderDrag.drag', { entry: reason.name })}
        title={t('orderDrag.dragTitle')}
      >
        <Grip />
      </button>
    ),
  };
  return <ReasonRow reason={reason} drag={drag} />;
}

function ReasonRow({ reason, drag }: { reason: JustificationReasonResponse; drag?: RowDrag }) {
  return (
    <SettingsRow
      name={reason.name}
      isArchived={reason.isArchived}
      setArchived={(isArchived) => api.updateJustificationReason(reason.id, { isArchived })}
      refresh={REFRESH}
      renderEditor={(close) => <ReasonEditor reason={reason} onDone={close} />}
      drag={drag}
    />
  );
}

/** Whether `name` can be saved: something typed, and not the "Outro" the form adds by itself. */
function canSaveName(name: string): boolean {
  return name.trim() !== '' && !isOtherReason(name);
}

/** Why a typed "Outro" cannot be saved. */
function OtherReasonNote({ name }: { name: string }) {
  const { t } = useTranslation();
  if (!isOtherReason(name)) return null;
  return (
    <p className="error-text settings-form__error" role="status">
      {t('settings.justificationReasons.otherIsFixed')}
    </p>
  );
}

function NewReasonForm() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const create = useListSave(api.createJustificationReason, REFRESH);

  const empty = () => {
    setName('');
    create.reset();
  };

  return (
    <AddForm
      title={t('settings.justificationReasons.new')}
      openLabel={t('settings.justificationReasons.add')}
      onClose={empty}
      canSave={canSaveName(name)}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={(close) => create.mutate({ name: name.trim() }, { onSuccess: close })}
    >
      <label className="stacked-field settings-add__name">
        <span className="stacked-field__label">{t('settings.justificationReasons.new')}</span>
        <input
          className="input"
          aria-label={t('settings.justificationReasons.newName')}
          placeholder={t('settings.name')}
          maxLength={JUSTIFICATION_REASON_MAX}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <OtherReasonNote name={name} />
      </label>
    </AddForm>
  );
}

function ReasonEditor({
  reason,
  onDone,
}: {
  reason: JustificationReasonResponse;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(reason.name);
  const changes = changesFrom({ name: reason.name }, { name: name.trim() });
  const save = useListSave(() => api.updateJustificationReason(reason.id, changes), REFRESH);

  return (
    <RowEditor
      name={reason.name}
      canSave={hasChanges(changes) && canSaveName(name)}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <input
        className="input settings-row__name-input"
        aria-label={t('settings.nameOf', { name: reason.name })}
        maxLength={JUSTIFICATION_REASON_MAX}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
      <OtherReasonNote name={name} />
    </RowEditor>
  );
}
