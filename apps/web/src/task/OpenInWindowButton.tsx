// "Abrir em janela" beside a task in a list (Equipes, Eu; owner requests 2026-12-03 and
// 2026-12-09): opens the task window over the view, like the button on a board's cards. A task
// open already goes where it is open instead (taskOpening.ts). Nothing on a view with no window.
import { useTranslation } from 'react-i18next';
import { OpenWindow } from '../components/icons.js';
import { useTaskWindowOpener } from './taskOpening.js';

export function OpenInWindowButton({ number, className }: { number: number; className: string }) {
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
