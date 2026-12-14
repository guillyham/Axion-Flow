// Titles start on one line; clicking reveals the full text even on read-only/finished tasks.
// The pencil, or a double click on the title, edits in place: Enter or blur saves, Escape cancels.
// Only people who may edit get either; a finished task stays read-only until it is reopened.
// The pencil sits just after the title's text, and after the end of its last line when the title
// is shown in full (owner request 2026-12-09). A button cannot flow over several lines like text,
// so the text is a plain span and the button that opens and closes it lies over the whole title,
// named by that span; the pencil sits above it (task.css).
// The text itself sits above that button too, so it can be selected and copied, also on a
// finished task, which has no edit field to copy from (bug 2026-12-14). A click on the text opens
// and closes the title like the button; a drag that selects, or the double and triple clicks that
// select a word or the whole title, do not.
import { useId, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from '../components/icons.js';

/** The API's limit for a title (`taskTitleInput` in @rr/shared), after trimming. */
const TITLE_MAX_LENGTH = 500;

export function TaskTitle({
  title,
  canEdit,
  onSave,
  version,
}: {
  title: string;
  canEdit: boolean;
  onSave: (title: string, version?: string) => void;
  version?: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  // A different title starts collapsed, including changes received from another person.
  const [expandedTitle, setExpandedTitle] = useState<string | null>(null);
  const expanded = expandedTitle === title;
  const startedVersion = useRef(version);
  const textId = useId();

  const finish = () => {
    if (draft === null || !canEdit) return;
    setDraft(null);
    setExpandedTitle(null);
    const trimmed = draft.trim();
    // An empty title is not allowed: leaving the field empty keeps the old one.
    if (trimmed !== '' && trimmed !== title) onSave(trimmed, startedVersion.current);
  };

  const startEditing = () => {
    startedVersion.current = version;
    setDraft(title);
  };

  const toggleExpanded = () => setExpandedTitle(expanded ? null : title);

  /** A click on the text toggles the title, unless the person is selecting it to copy. */
  const clickText = (event: MouseEvent) => {
    if (event.detail > 1 || isSelectingText()) return;
    toggleExpanded();
  };

  if (draft !== null && canEdit) {
    return (
      <input
        className="task-title__input"
        aria-label={t('taskScreen.title')}
        value={draft}
        maxLength={TITLE_MAX_LENGTH}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            finish();
          }
          if (event.key === 'Escape') {
            // Only the field closes, not the window around the screen.
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }
        }}
      />
    );
  }

  return (
    <h1 className={expanded ? 'task-title task-title--expanded' : 'task-title'} aria-label={title}>
      <button
        type="button"
        className="task-title__button"
        aria-labelledby={textId}
        aria-expanded={expanded}
        title={t(expanded ? 'taskScreen.collapseTitle' : 'taskScreen.expandTitle')}
        onClick={toggleExpanded}
        onDoubleClick={canEdit ? startEditing : undefined}
      />
      {/* Mouse only: the button under it is the control for the keyboard and screen readers. */}
      <span
        className="task-title__text"
        id={textId}
        onClick={clickText}
        onDoubleClick={canEdit ? startEditing : undefined}
      >
        {title}
      </span>
      {canEdit && (
        <button
          type="button"
          className="icon-button task-title__edit"
          aria-label={t('taskScreen.editTitle')}
          title={t('taskScreen.editTitle')}
          onClick={startEditing}
        >
          <Pencil />
        </button>
      )}
    </h1>
  );
}

/** Whether some text is selected: a drag that just ended selected part of the title. */
function isSelectingText(): boolean {
  const selection = document.getSelection();
  return selection !== null && !selection.isCollapsed;
}
