// Descrição: the task's rich-text description, in the same editor as the new-task form.
//
// It opens for reading: formatted, no toolbar, links and checklist boxes working (a tick saves at
// once). Editar, a pencil at the right end of the tab row (EditDescriptionButton, placed there by
// TaskParts), or a click on the empty description's prompt opens the editor with its toolbar,
// with Concluir at the toolbar's right end (where the new-task form has full screen); Concluir or
// Esc saves and goes back to reading. Neither switch moves the page. Which mode is shown belongs
// to this screen only and is not stored; TaskParts holds it, since Editar lives in its row.
//
// `canEdit` false (taskRights' canEditContent: a finished task, or a follower without "pode
// editar") means only read: no prompt, and its checklist boxes cannot be ticked. On a finished task
// LockedHint takes Editar's place.
//
// While editing it saves by itself a set time after the first change not yet saved (later typing
// does not push that back): `autosaveMinutes`, the person's "Salvar descrição automaticamente" in
// Meu perfil, 5 minutes unless they chose otherwise; null never saves by itself. Concluir, Esc,
// leaving the task and hiding the browser tab (closing or leaving it) save at once. Each save is a
// "mudou a descrição" in Registro, so typing alone, or clicking elsewhere on the page, does not
// save. The API stores sanitized HTML. Text that the editor merely writes its own way (an imported
// description) is not a change and is not sent (richText/editorForm.ts).
//
// Someone who may not edit the task (`canEdit` false: a follower without "pode editar") only
// reads it: no Editar, no prompt to write one, and checklist boxes that cannot be ticked.
import { DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES, type DescriptionAutosaveMinutes } from '@rr/shared';
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from '../components/icons.js';
import { sameEditorContent } from '../richText/editorForm.js';
import { RichTextEditor } from '../richText/RichTextEditor.js';
import { SaveState } from './SaveState.js';
import { useTextStaysInPlace } from './useTextStaysInPlace.js';
import { api } from '../api.js';

/**
 * The changes typed and not saved yet, for the task screen to ask about before a delivery would
 * end the editing (useDeliveryCheck.ts): whether there are any, and dropping them, which closes
 * the editor without saving.
 */
export type UnsavedEdits = { hasChanges(): boolean; discard(): void };

/** Typed text not saved yet, with what was saved when it was typed and how to save it. */
type Unsaved = { html: string; saved: string; onSave: (description: string | null) => void };

/** Saves the waiting text now, if it is a change to what was saved, and stops the timer. */
function saveNow(timer: RefObject<number | undefined>, pending: RefObject<Unsaved | null>) {
  window.clearTimeout(timer.current);
  timer.current = undefined;
  const unsaved = pending.current;
  pending.current = null;
  if (unsaved && !sameEditorContent(unsaved.html, unsaved.saved)) {
    unsaved.onSave(unsaved.html === '' ? null : unsaved.html);
  }
}

/** The task's number and title: the expanded editor's heading, as much of it as is known. */
function expandedTitle(taskNumber: number | undefined, title: string | undefined) {
  const parts = [taskNumber === undefined ? null : `#${taskNumber}`, title ?? null];
  const known = parts.filter((part) => part !== null);
  return known.length === 0 ? undefined : known.join(' ');
}

/** Editar: a pencil with no text, named and titled "Editar", that opens the editor. */
export function EditDescriptionButton({
  onClick,
  disabled = false,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const label = t('taskScreen.editDescription');
  return (
    <button
      type="button"
      className="task-description__edit"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Pencil size={15} />
    </button>
  );
}

/** In Editar's place on a finished task: why it cannot be edited, and Reabrir when it can be. */
export function LockedHint({ onReopen }: { onReopen: (() => void) | null }) {
  const { t } = useTranslation();
  return (
    <span className="task-description__locked">
      {t('taskScreen.lockedHint')}
      {onReopen && (
        <button type="button" className="task-description__reopen" onClick={onReopen}>
          {t('taskScreen.reopen')}
        </button>
      )}
    </span>
  );
}

export function Description({
  description,
  boardId = null,
  placeholder,
  canEdit,
  isEditing,
  onEditingChange,
  onSave,
  version,
  taskNumber,
  title,
  updatedAt,
  isSaving = false,
  isFinishing = false,
  autosaveMinutes = DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES,
  unsavedEdits,
}: {
  description: string | null;
  /** The task's board, for the # picker's Este quadro. */
  boardId?: string | null;
  /** The empty description's prompt; a task's by default (the project page has its own). */
  placeholder?: string;
  /** False: read only, nothing to click that would change it. */
  canEdit: boolean;
  isEditing: boolean;
  onEditingChange: (isEditing: boolean) => void;
  onSave: (description: string | null, version?: string) => void;
  version?: string;
  taskNumber?: number;
  /** The task's title, with its number the expanded editor's heading. */
  title?: string;
  /** The task's last save, for "Salvo há …" under the expanded editor. */
  updatedAt?: string;
  isSaving?: boolean;
  isFinishing?: boolean;
  /** How long after the first unsaved change it saves by itself; null: only on Concluir. */
  autosaveMinutes?: DescriptionAutosaveMinutes;
  /** Filled while shown: the task screen asks through it before a delivery (UnsavedEdits). */
  unsavedEdits?: RefObject<UnsavedEdits | null>;
}) {
  const { t } = useTranslation();
  const prompt = placeholder ?? t('taskScreen.descriptionPlaceholder');
  const saved = description ?? '';
  // What is being typed; null while the editor is not being used, so a change saved elsewhere
  // (another person, the other screen) shows at once.
  const [draft, setDraft] = useState<string | null>(null);
  const [imagesPending, setImagesPending] = useState(false);
  const previousSaved = useRef(saved);
  useEffect(() => {
    if (!isEditing && previousSaved.current !== saved) setDraft(null);
    previousSaved.current = saved;
  }, [saved, isEditing]);
  const timer = useRef<number | undefined>(undefined);
  // The latest typed text, for the timer and for leaving the screen mid-typing.
  const pending = useRef<Unsaved | null>(null);
  const startedVersion = useRef(version);
  useEffect(() => {
    if (isEditing) startedVersion.current = version;
  }, [isEditing]);

  // Leaving the screen while a save waits for the pause: save now. Closing or leaving the browser
  // tab unmounts nothing, but hides the page first.
  useEffect(() => {
    const pageHidden = () => {
      if (document.visibilityState === 'hidden') saveNow(timer, pending);
    };
    document.addEventListener('visibilitychange', pageHidden);
    return () => {
      document.removeEventListener('visibilitychange', pageHidden);
      saveNow(timer, pending);
    };
  }, []);

  // Kept current on every render: `discard` closes the editor through this render's callback.
  useEffect(() => {
    if (!unsavedEdits) return;
    unsavedEdits.current = {
      hasChanges: () => {
        const unsaved = pending.current;
        return unsaved !== null && !sameEditorContent(unsaved.html, unsaved.saved);
      },
      discard: () => {
        window.clearTimeout(timer.current);
        timer.current = undefined;
        pending.current = null;
        setDraft(null);
        onEditingChange(false);
      },
    };
    return () => {
      unsavedEdits.current = null;
    };
  });

  const type = (html: string) => {
    if (!isEditing) {
      // Reading: the only change is a ticked box, saved on its own at once. On opening, the
      // editor may also write an imported description its own way (an empty line after a last
      // list): that is no change and must not be saved.
      if (!sameEditorContent(html, saved)) {
        const value = html === '' ? null : html;
        if (version === undefined) onSave(value);
        else onSave(value, version);
      }
      return;
    }
    setDraft(html);
    const editingVersion = startedVersion.current;
    pending.current = {
      html,
      saved,
      onSave: (value) => {
        if (editingVersion === undefined) onSave(value);
        else onSave(value, editingVersion);
      },
    };
    // The first change not yet saved starts the wait; later typing only updates what it saves.
    if (timer.current === undefined && autosaveMinutes !== null) {
      timer.current = window.setTimeout(() => saveNow(timer, pending), autosaveMinutes * 60_000);
    }
  };

  const finishEditing = () => {
    if (imagesPending) return;
    saveNow(timer, pending);
    if (draft === saved) setDraft(null);
    onEditingChange(false);
  };

  // Esc while editing is Concluir. Full screen, inside the editor, takes its Esc first (it stops
  // the event there); the editor itself marks Esc as handled, so defaultPrevented says nothing.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isEditing || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finishEditing();
  };

  const isEmptyWhileReading = !isEditing && saved === '';
  const root = useRef<HTMLDivElement>(null);
  // Finishing hides the toolbar while its lease release is still in flight. Preserve the
  // text at that transition too, rather than waiting for the later editing-state update.
  useTextStaysInPlace(root, isEditing && !isFinishing);

  return (
    <div className="task-description" ref={root} onKeyDown={onKeyDown}>
      {isEmptyWhileReading && !canEdit && (
        <p className="task-description__none">{t('taskScreen.noDescription')}</p>
      )}
      {isEmptyWhileReading && canEdit && (
        <button
          type="button"
          className="task-description__empty"
          onClick={() => onEditingChange(true)}
        >
          {prompt}
        </button>
      )}
      {/* Kept mounted while hidden, so Editar on an empty description puts the cursor in it. */}
      <div className="task-description__text" hidden={isEmptyWhileReading}>
        <RichTextEditor
          label={t('taskScreen.description')}
          placeholder={prompt}
          value={draft ?? saved}
          isEditable={isEditing && !isFinishing}
          canTickWhileReading={canEdit}
          boardId={boardId}
          taskNumber={taskNumber}
          expandedTitle={expandedTitle(taskNumber, title)}
          expandedFooter={
            updatedAt === undefined ? undefined : (
              <SaveState updatedAt={updatedAt} isSaving={isSaving} />
            )
          }
          onImagesPendingChange={setImagesPending}
          onUploadImage={
            taskNumber === undefined
              ? undefined
              : async (file) => {
                  const uploaded = await api.uploadAttachment(taskNumber, file);
                  return { attachmentId: uploaded.id, src: uploaded.url, alt: uploaded.fileName };
                }
          }
          toolbarEnd={
            <button
              type="button"
              className="button"
              onClick={finishEditing}
              disabled={imagesPending || isFinishing}
            >
              {t('taskScreen.finishDescription')}
            </button>
          }
          onChange={type}
        />
      </div>
    </div>
  );
}
