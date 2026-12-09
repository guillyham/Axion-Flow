// The frame both person editors share: Editar a person (PersonEditor.tsx) and Nova pessoa
// (NewPersonEditor.tsx). It opens inside Configurações › Usuários in place of the list, not as a
// modal over the panel (owner, 2026-12-03: "not in modals… with a back button to return to the
// list"). At the top, kept in view while the editor scrolls: "← Usuários", then the photo or
// initials with the title and, at the right, Cancelar and Salvar (owner, 2026-12-03). Below, two
// columns (owner sketch, 2026-12-03): the main one with the form's cards (Dados, Jornada) and what
// follows them, and a narrow side one (the person's calendar, Férias e folgas). Parts that save
// on their own sit outside the form, since a form cannot hold another. Opened from a cell of the
// Usuários table (owner, 2026-12-09), it scrolls to that cell's part (`data-person-section`) and
// puts the focus there.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { initials } from '../components/AppShell.js';
import { ChevronLeft, Person } from '../components/icons.js';
import { PersonPhoto } from '../components/PersonPhoto.js';
import { saveErrorText } from './useListSave.js';

const FIRST_FIELD = 'input:not(:disabled), select:not(:disabled)';
/** In a part opened at: its first field, or its first button (a picker, "Adicionar …"). */
const FIRST_CONTROL = 'input:not(:disabled), select:not(:disabled), button:not(:disabled)';

/** Focuses `openAt`'s part and scrolls it into view; the form's first field otherwise. */
function focusOpeningField(
  editor: HTMLElement | null,
  form: HTMLFormElement | null,
  openAt?: string,
) {
  const part = openAt
    ? (editor?.querySelector<HTMLElement>(`[data-person-section="${openAt}"]`) ?? null)
    : null;
  const field =
    part?.querySelector<HTMLElement>(FIRST_CONTROL) ??
    form?.querySelector<HTMLElement>(FIRST_FIELD);
  // The part's own scroll below puts it under the editor's top bar, not behind it.
  field?.focus({ preventScroll: part !== null });
  part?.scrollIntoView?.({ block: 'start' });
}

export function PersonEditorFrame({
  title,
  subtitle,
  avatarName,
  photoUrl = null,
  canSave,
  error,
  onSubmit,
  onBack,
  children,
  afterForm,
  side,
  extraAction,
  openAt,
}: {
  title: string;
  /** Under the title: "username · email" for someone saved. */
  subtitle?: string;
  /** Whose initials the avatar shows; empty for none yet. */
  avatarName: string;
  photoUrl?: string | null;
  canSave: boolean;
  error: Error | null;
  onSubmit: () => void;
  /** Back to the list, saving nothing. */
  onBack: () => void;
  /** The form's fields; the first one that can be changed takes the focus. */
  children: ReactNode;
  /** Under the form, in the main column: parts with forms of their own. */
  afterForm?: ReactNode;
  /** The narrow column at the right; none (Nova pessoa) gives the main column the whole width. */
  side?: ReactNode;
  /** Before Cancelar: an action that saves on its own (Desativar, Reativar). */
  extraAction?: ReactNode;
  /** The part to open at, marked `data-person-section`; the top when none. */
  openAt?: string;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const editor = useRef<HTMLElement>(null);
  // What opened the editor ("Adicionar usuário", a person's name), read before the editor takes
  // the focus; the list stays mounted (hidden) under it, so going back can return there.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    focusOpeningField(editor.current, form.current, openAt);
    return () => opener?.focus();
  }, [opener, openAt]);
  // The error sits at the end of the form, but Excluir and Desativar are up in the header: a
  // refusal from them would land out of view on a short screen (an install at 800 x 600).
  const errorText = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorText.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);

  return (
    <section
      ref={editor}
      className="person-editor"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        // The panel is a <dialog>: without this, the same Esc would close it too.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <header className="person-editor__top">
        <button type="button" className="person-editor__back" onClick={onBack}>
          <ChevronLeft />
          {t('settings.users.backToList')}
        </button>
        <div className="person-editor__header">
          <span className="avatar person-editor__avatar" aria-hidden="true">
            {/* No name typed yet (Nova pessoa): a plain figure, not the initials' "?". */}
            <PersonPhoto
              url={photoUrl}
              fallback={avatarName.trim() === '' ? <Person /> : initials(avatarName)}
            />
          </span>
          <div className="person-editor__heading">
            <h3 className="person-editor__title" id={headingId}>
              {title}
            </h3>
            {subtitle && <span className="person-editor__sub">{subtitle}</span>}
          </div>
          <div className="person-editor__actions">
            {extraAction}
            <button type="button" className="button button--ghost" onClick={onBack}>
              {t('settings.cancel')}
            </button>
            <button type="submit" form={formId} className="button" disabled={!canSave}>
              {t('settings.save')}
            </button>
          </div>
        </div>
      </header>
      <div
        className={
          side ? 'person-editor__layout person-editor__layout--with-side' : 'person-editor__layout'
        }
      >
        <div className="person-editor__main">
          <form
            ref={form}
            id={formId}
            className="person-editor__form"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave) onSubmit();
            }}
          >
            {children}
            {error && (
              <p ref={errorText} className="error-text" role="alert">
                {saveErrorText(t, error)}
              </p>
            )}
          </form>
          {afterForm}
        </div>
        {side && <div className="person-editor__side">{side}</div>}
      </div>
    </section>
  );
}
