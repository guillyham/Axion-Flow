// A button that opens the new-task form on the board tab's board, in its Backlog (board.dc.html):
// "Nova tarefa" in the top bar and the + at the end of a task's tab strip (tab-dark.html). Nothing
// shows before the person has opened a board, since the form needs one, nor for someone whose
// profile does not let them create tasks (`tasks.create`, spec §23).
import { useState, type ReactNode } from 'react';
import { useCan } from '../permissions/can.js';
import { usePreferences } from '../preferences.js';
import { NewTaskDialog } from './NewTaskDialog.js';

export function NewTaskLauncher({
  className,
  label,
  children,
}: {
  className: string;
  /** For an icon-only button: its name and tooltip. */
  label?: string;
  children: ReactNode;
}) {
  const { preferences } = usePreferences();
  const [isOpen, setIsOpen] = useState(false);
  const mayCreateTasks = useCan('tasks.create');
  if (preferences.boardId === null || !mayCreateTasks) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        onClick={() => setIsOpen(true)}
      >
        {children}
      </button>
      {isOpen && (
        <NewTaskDialog
          preset={{ boardId: preferences.boardId }}
          onClose={() => setIsOpen(false)}
          onCreated={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
