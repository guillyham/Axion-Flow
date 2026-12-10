// A middle-button click on a task tab (owner request 2026-12-10, "Botão do meio numa aba" in Meu
// perfil, `tabMiddleClick` in @rr/shared preferences). With "Fecha a aba" the tab closes, as its ×
// closes it. With "Abre numa nova aba do navegador" the app stays out of the way: a tab is a link
// to its task, so the browser opens the task in a new browser tab, as it did before the choice.
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { TabMiddleClickChoice } from '@rr/shared';

/** `MouseEvent.button` of the middle button (the wheel). */
const MIDDLE_BUTTON = 1;

type MiddleClickHandlers = {
  onMouseDown?: (event: ReactMouseEvent) => void;
  onAuxClick?: (event: ReactMouseEvent) => void;
};

/**
 * The tab's mouse handlers for the person's choice. Only when the click closes the tab does the
 * browser lose its own middle-button actions: pressing the wheel would start its autoscroll, and
 * the click on the link would open the task in a new browser tab.
 */
export function middleClickHandlers(
  choice: TabMiddleClickChoice,
  closeTab: () => void,
): MiddleClickHandlers {
  if (choice !== 'closeTab') return {};
  return {
    onMouseDown: (event) => {
      if (event.button === MIDDLE_BUTTON) event.preventDefault();
    },
    onAuxClick: (event) => {
      if (event.button !== MIDDLE_BUTTON) return;
      event.preventDefault();
      closeTab();
    },
  };
}
