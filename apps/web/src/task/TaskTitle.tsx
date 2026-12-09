// Titles start on one line; clicking reveals the full text even on read-only/finished tasks.
// The pencil, or a double click on the title, edits in place: Enter or blur saves, Escape cancels.
// Only people who may edit get either; a finished task stays read-only until it is reopened.
import { useRef, useState } from 'react';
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
    <h1 className="task-title" aria-label={title}>
      <button
        type="button"
        className="task-title__button"
        aria-expanded={expanded}
        title={t(expanded ? 'taskScreen.collapseTitle' : 'taskScreen.expandTitle')}
        onClick={() => setExpandedTitle(expanded ? null : title)}
        onDoubleClick={canEdit ? startEditing : undefined}
      >
        {title}
      </button>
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
