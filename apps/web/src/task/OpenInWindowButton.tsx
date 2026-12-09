// "Abrir em janela" beside a task in a list (Equipes, Eu; owner requests 2026-12-03 and
// 2026-12-09): opens the task window over the view, like the button on a board's cards. A task
// open already goes where it is open instead (taskOpening.ts). Nothing on a view with no window.
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { OpenWindow } from '../components/icons.js';
import { TaskWindowOpenerContext, useTaskWindowOpener } from './taskOpening.js';

type Props = { number: number; className: string };

export function OpenInWindowButton(props: Props) {
  // Checked before anything else: a view without a window needs none of the opener's data.
  const hasWindow = useContext(TaskWindowOpenerContext) !== null;
  return hasWindow ? <WindowButton {...props} /> : null;
}

function WindowButton({ number, className }: Props) {
  const { t } = useTranslation();
  const openWindow = useTaskWindowOpener();
  if (openWindow === null) return null;
  return (
    <button
      type="button"
      className={className}
      aria-label={t('task.openInWindow', { number })}
      title={t('taskWindow.open')}
      onClick={() => openWindow(number)}
    >
      <OpenWindow />
    </button>
  );
}
