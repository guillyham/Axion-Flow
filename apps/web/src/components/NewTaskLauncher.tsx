// "Nova tarefa" in the top bar: opens the new-task form on the board the person last opened, in
// its Backlog (board.dc.html). Someone who has not opened a board yet gets the form with no board,
// and picks one there (Quadro). It shows on every screen for whoever's profile lets them create
// tasks (`tasks.create`, spec §23), and only for them. Regression (production, 2026-12-10): it
// also waited for a last board, so a person given the switch saw no button until they opened one.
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
  if (!mayCreateTasks) return null;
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
