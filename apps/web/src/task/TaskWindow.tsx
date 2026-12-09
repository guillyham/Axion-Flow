// The task window (spec §25): "Abrir em janela" on a card opens the task in a large dialog over
// the board, so the person keeps their place. Inside is the same TaskScreen as the task tab; the
// window adds only a thin bar with "board / #number", "Abrir em aba" and close (board.dc.html).
// It is on the view's URL as `?task=<number>`, so a reload or a shared link opens it again.
// Equipes and Eu have it too, for people who open tasks in the window (taskOpening.ts); its bar
// then reads "Equipes / #number". "Abrir em aba" remembers the view under it, so closing the tab
// goes back there (taskOrigins.ts).
// "Mover para mini janela" turns it into a small floating window that leaves the board usable
// (task-windows/, design docs/superpowers/specs/2026-12-03-mini-task-windows-design.md).
import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { parseTaskNumber } from '../routes/task.js';
import { Close, MiniWindowIcon, TabIcon } from '../components/icons.js';
import { useMiniWindows } from '../task-windows/miniWindowsContext.js';
import { TaskScreen } from './TaskScreen.js';
import { scrollPositions } from '../components/pageScroll.js';
import { rememberTaskOrigin, type TaskOrigin } from './taskOrigins.js';

export type TaskWindowSearch = { task?: number };

/** The board route's search: `?task=<number>` opens that task's window; anything else, none. */
export function taskWindowSearch(search: Record<string, unknown>): TaskWindowSearch {
  const number = parseTaskNumber(String(search.task ?? ''));
  return number === null ? {} : { task: number };
}

/** The view under the window, without it: where closing the task's tab goes back to. */
function viewUnderTheWindow(): TaskOrigin {
  const params = new URLSearchParams(window.location.search);
  params.delete('task');
  const query = params.toString();
  const href = `${window.location.pathname}${query === '' ? '' : `?${query}`}`;
  return { href, scroll: scrollPositions() };
}

export function TaskWindow({
  number,
  viewName,
  onClose,
}: {
  number: number;
  /** The view under the window, first in the bar: the board's name, or Equipes. */
  viewName: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const miniWindows = useMiniWindows();

  // The dialog closes first, so focus is back on what opened it (the card's button) before the
  // mini window takes it: that is where focus returns when the mini window closes.
  const moveToMiniWindow = () => {
    dialog.current?.close();
    miniWindows.openMiniWindow(number);
    onClose();
  };

  // A modal <dialog>: the board behind it is inert and focus stays inside. Closing it on the way
  // out puts focus back where it was (the card's button).
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="task-window"
      aria-label={t('task.number', { number })}
      onCancel={(event) => {
        // Esc: React decides, by leaving the URL. A dialog opened inside the window (Ajustar
        // tempo, Clonar…) sends its own cancel up the React tree too: that one is not ours.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="task-window__bar">
        <span>{viewName}</span>
        <span aria-hidden="true">/</span>
        <span className="task-window__number">#{number}</span>
        <span className="task-window__spacer" />
        {miniWindows.isAvailable && (
          <button type="button" className="task-window__open-tab" onClick={moveToMiniWindow}>
            <MiniWindowIcon />
            {t('taskWindow.toMini')}
          </button>
        )}
        {/* "Abrir em aba" asks for the tab itself, so it goes there whatever the person chose
            for clicks on tasks (task/TaskNavigationGuard.tsx). */}
        <Link
          to="/tasks/$number"
          params={{ number: String(number) }}
          ignoreBlocker
          className="task-window__open-tab"
          onClick={() => rememberTaskOrigin(number, viewUnderTheWindow())}
        >
          <TabIcon />
          {t('taskWindow.openInTab')}
        </Link>
        <button
          type="button"
          className="icon-button task-window__close"
          aria-label={t('taskWindow.close')}
          title={t('taskWindow.close')}
          onClick={onClose}
        >
          <Close />
        </button>
      </div>
      <TaskScreen number={number} />
    </dialog>
  );
}
