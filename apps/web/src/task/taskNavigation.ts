// What going to a task's page does (owner decision 2026-12-03, "Abrir tarefas em" in Meu perfil).
// A plain click on a task anywhere (a board card or row, Equipes, Eu, the search, a link in a
// comment) is a navigation to `/tasks/<number>`, and a task always opens as a tab. The person
// chooses whether that click goes to the tab or stays on the current screen while the tab joins
// the strip. A task already open is never opened twice (openTaskPlaces.ts): its tab is shown or
// highlighted, or its mini window brought forward. TaskNavigationGuard.tsx applies the outcome.
import type { TaskOpeningChoice } from '@rr/shared';
import { whereTaskIsOpen, type OpenTasks } from './openTaskPlaces.js';

export type TaskNavigationOutcome =
  /** The navigation goes ahead: the task page opens its tab, or shows the one it has. */
  | 'goToTask'
  /** The task is in a mini window and has no tab: that window comes forward, the screen stays. */
  | 'bringMiniWindowForward'
  /** "Continuar aqui" for a task open as a tab: the screen stays and its tab is highlighted. */
  | 'highlightTab'
  /** "Continuar aqui" for a task not open yet: its tab is added and highlighted, the screen stays. */
  | 'addTabAndStay';

export function taskNavigationOutcome(
  number: number,
  choice: TaskOpeningChoice,
  open: OpenTasks,
): TaskNavigationOutcome {
  const place = whereTaskIsOpen(number, open);
  if (place === 'miniWindow') return 'bringMiniWindowForward';
  if (choice === 'goToTab') return 'goToTask';
  if (place === 'tab') return 'highlightTab';
  return 'addTabAndStay';
}
