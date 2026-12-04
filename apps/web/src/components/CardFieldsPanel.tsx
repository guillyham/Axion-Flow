// "Personalizar cards" (board.dc.html): a panel on the right of the board where a person picks what
// the board's cards show besides the title. "Todos" ticks or unticks every field; the preview card
// follows the ticks; Salvar keeps the choice, Cancelar and Esc drop it. The choice is this
// board's, kept in the person's preferences (board/cardFields.ts).
import { CARD_FIELDS, type CardField } from '@rr/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { everyCardField, type CardFields } from '../board/cardFields.js';
import { useCardFields } from '../board/useCardFields.js';
import { Close } from './icons.js';
import { useModal } from './useModal.js';

function AllFieldsBox({
  fields,
  onChange,
}: {
  fields: CardFields;
  onChange: (f: CardFields) => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLInputElement>(null);
  const shownCount = CARD_FIELDS.filter((field) => fields[field]).length;
  const isAll = shownCount === CARD_FIELDS.length;

  useEffect(() => {
    if (box.current) box.current.indeterminate = shownCount > 0 && !isAll;
  }, [shownCount, isAll]);

  return (
    <label className="check card-fields__all">
      <input
        ref={box}
        type="checkbox"
        checked={isAll}
        onChange={(event) => onChange(everyCardField(event.target.checked))}
      />
      {t('cardFields.all')}
    </label>
  );
}

function FieldBox({
  field,
  fields,
  onChange,
}: {
  field: CardField;
  fields: CardFields;
  onChange: (f: CardFields) => void;
}) {
  const { t } = useTranslation();
  const hint = t(`cardFields.hint.${field}`, { defaultValue: '' });
  return (
    <label className="check card-fields__field">
      <input
        type="checkbox"
        checked={fields[field]}
        onChange={(event) => onChange({ ...fields, [field]: event.target.checked })}
      />
      <span>
        {t(`cardFields.field.${field}`)}
        {hint && <span className="card-fields__hint">{hint}</span>}
      </span>
    </label>
  );
}

/** A card drawn with the ticked fields only, so the choice can be seen before saving. */
function PreviewCard({ fields }: { fields: CardFields }) {
  const { t } = useTranslation();
  return (
    <div className="card-fields__preview" aria-hidden="true">
      <div className="card-fields__card">
        <div className="card-fields__card-body">
          <div className="card-fields__card-top">
            {fields.assignee && <span className="card-fields__avatar" />}
            <span className="card-fields__spacer" />
            {fields.dueDate && <span>{t('cardFields.preview.dueDate')}</span>}
            {fields.number && <span>#1</span>}
          </div>
          {fields.project && (
            <div className="card-fields__muted">{t('cardFields.field.project')}</div>
          )}
          <div className="card-fields__title">{t('cardFields.preview.title')}</div>
          <div className="card-fields__card-tags">
            {fields.type && <span className="card-fields__type">{t('cardFields.field.type')}</span>}
            {fields.tags && <span className="card-fields__tag">{t('cardFields.preview.tag')}</span>}
            {fields.counts && <span className="card-fields__counts">0/0 · 0</span>}
          </div>
        </div>
        {fields.play && (
          <div className="card-fields__timer">
            <span className="card-fields__play" />
            <span>0:00:00</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function CardFieldsPanel({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const saved = useCardFields(boardId);
  const [draft, setDraft] = useState<CardFields>(saved.fields);

  const save = () => {
    saved.save(draft);
    onClose();
  };

  return (
    <dialog
      ref={modal.ref}
      className="side-panel card-fields"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
      // A click on the backdrop (the dialog element itself, outside the panel) closes it unsaved.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="side-panel__inner">
        <div className="side-panel__header">
          <div className="side-panel__title-row">
            <h2 className="side-panel__title" id={headingId}>
              {t('cardFields.title')}
            </h2>
            <button
              type="button"
              className="icon-button side-panel__close"
              aria-label={t('cardFields.closeUnsaved')}
              title={t('cardFields.closeUnsaved')}
              onClick={onClose}
            >
              <Close />
            </button>
          </div>
          <p className="side-panel__intro">{t('cardFields.intro')}</p>
        </div>
        <div className="side-panel__body">
          <AllFieldsBox fields={draft} onChange={setDraft} />
          <div className="card-fields__divider" />
          {CARD_FIELDS.map((field) => (
            <FieldBox key={field} field={field} fields={draft} onChange={setDraft} />
          ))}
          <div className="card-fields__note">{t('cardFields.titleAlways')}</div>
          <div className="card-fields__preview-label">{t('cardFields.preview.label')}</div>
          <PreviewCard fields={draft} />
        </div>
        <div className="side-panel__footer">
          <button type="button" className="button button--outline" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button type="button" className="button" onClick={save}>
            {t('cardFields.save')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
