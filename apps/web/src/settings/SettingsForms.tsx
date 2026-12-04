// The two forms every tab of the Configurações panel has: "Adicionar …" at the top of the list
// and a row's inline editor. Each tab puts its own fields inside; the buttons, the busy state and
// the error line are the same everywhere.
import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { PlusSmall } from '../components/icons.js';
import { saveErrorText } from './useListSave.js';
import { SettingsAddFormTarget } from './SettingsAddFormTarget.js';

type FormState = {
  /** Whether what is typed can be saved (a name, a client…). */
  canSave: boolean;
  isSaving: boolean;
  error: Error | null;
  onSubmit: () => void;
};

function submitter({ canSave, isSaving, onSubmit }: FormState) {
  return (event: FormEvent) => {
    event.preventDefault();
    if (canSave && !isSaving) onSubmit();
  };
}

/** Why a save failed, in pt-BR; nothing when it did not. */
export function SaveError({ error }: { error: Error | null }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <p className="error-text settings-form__error" role="alert">
      {saveErrorText(t, error)}
    </p>
  );
}

/**
 * "Adicionar tipo", "Adicionar usuário"…: the same in every tab (user request 2026-11-29). Closed,
 * it is only that button; clicking it shows the fields, focused on the first, with Salvar and
 * Cancelar. Cancelar and Esc close it without leaving the panel, and so does a save that worked.
 * `onClose` runs whenever it closes, for the tab to empty its fields; `onSubmit` gets `close`, to
 * call once the item is saved.
 */
export function AddForm({
  title,
  openLabel,
  onSubmit,
  onClose,
  children,
  ...state
}: Omit<FormState, 'onSubmit'> & {
  /** The form's name, like "Novo tipo". */
  title: string;
  /** The button that opens it, like "Adicionar tipo". */
  openLabel: string;
  onSubmit: (close: () => void) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const listTarget = useContext(SettingsAddFormTarget);
  const form = useRef<HTMLFormElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  // Focus goes to the first field on opening, and back to the button on closing, but not when
  // the tab first shows.
  const hasToggled = useRef(false);

  useEffect(() => {
    if (!hasToggled.current) return;
    if (isOpen) form.current?.querySelector<HTMLElement>(FIRST_FIELD)?.focus();
    else openButton.current?.focus();
  }, [isOpen]);

  const toggle = (open: boolean) => {
    hasToggled.current = true;
    setIsOpen(open);
    if (!open) onClose();
  };
  const close = () => toggle(false);

  if (!isOpen) {
    return (
      <button
        type="button"
        ref={openButton}
        className="button settings-add__open"
        onClick={() => toggle(true)}
      >
        <PlusSmall />
        {openLabel}
      </button>
    );
  }

  const fields = (
    <form
      ref={form}
      className="settings-add"
      aria-label={title}
      onSubmit={submitter({ ...state, onSubmit: () => onSubmit(close) })}
      onKeyDown={(event) => {
        // Esc closes the form only; the panel stays open.
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        event.preventDefault();
        close();
      }}
    >
      <div className="settings-add__fields">{children}</div>
      <div className="settings-add__buttons">
        <button
          type="submit"
          className="button settings-add__submit"
          disabled={!state.canSave || state.isSaving}
        >
          {t('settings.save')}
        </button>
        <button type="button" className="button button--ghost" onClick={close}>
          {t('settings.cancel')}
        </button>
      </div>
      <SaveError error={state.error} />
    </form>
  );
  return listTarget ? createPortal(fields, listTarget) : fields;
}

/** The first thing to type in or choose, which gets focus when the form opens. */
const FIRST_FIELD = 'input:not([type="hidden"]):not(:disabled), select, textarea';

/** A row being edited: its fields, then Salvar and Cancelar. */
export function RowEditor({
  name,
  onCancel,
  children,
  ...state
}: FormState & { name: string; onCancel: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <form
      className="settings-row__editor"
      aria-label={t('settings.editOf', { name })}
      onSubmit={submitter(state)}
      onKeyDown={(event) => {
        // Esc leaves the row as it was, and keeps the panel open.
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <div className="settings-row__fields">
        {children}
        <button
          type="submit"
          className="button settings-row__button"
          disabled={!state.canSave || state.isSaving}
          aria-label={t('settings.saveOf', { name })}
        >
          {t('settings.save')}
        </button>
        <button
          type="button"
          className="button button--ghost settings-row__button"
          onClick={onCancel}
        >
          {t('settings.cancel')}
        </button>
      </div>
      <SaveError error={state.error} />
    </form>
  );
}
