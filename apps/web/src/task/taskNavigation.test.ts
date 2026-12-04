import { describe, expect, it } from 'vitest';
import { taskNavigationOutcome } from './taskNavigation.js';

const nothingOpen = { taskTabs: [], miniWindowNumbers: [] };

describe('taskNavigationOutcome with "Ir para a aba da tarefa"', () => {
  it('goes to the task, whose page opens its tab', () => {
    expect(taskNavigationOutcome(7, 'goToTab', nothingOpen)).toBe('goToTask');
  });

  it('goes to the tab the task already has, never a second one', () => {
    expect(taskNavigationOutcome(7, 'goToTab', { taskTabs: [3, 7], miniWindowNumbers: [] })).toBe(
      'goToTask',
    );
  });

  it('brings forward the mini window of a task that has no tab', () => {
    expect(taskNavigationOutcome(7, 'goToTab', { taskTabs: [], miniWindowNumbers: [7] })).toBe(
      'bringMiniWindowForward',
    );
  });
});

describe('taskNavigationOutcome with "Abrir a aba e continuar aqui"', () => {
  it('adds the tab and stays on the screen', () => {
    expect(taskNavigationOutcome(7, 'stayHere', nothingOpen)).toBe('addTabAndStay');
  });

  it('only highlights the tab of a task open as a tab already', () => {
    expect(taskNavigationOutcome(7, 'stayHere', { taskTabs: [3, 7], miniWindowNumbers: [] })).toBe(
      'highlightTab',
    );
  });

  it('brings forward the mini window of a task that has no tab', () => {
    expect(taskNavigationOutcome(7, 'stayHere', { taskTabs: [], miniWindowNumbers: [7] })).toBe(
      'bringMiniWindowForward',
    );
  });

  it('highlights the tab of a task that has both a tab and a mini window', () => {
    expect(taskNavigationOutcome(7, 'stayHere', { taskTabs: [7], miniWindowNumbers: [7] })).toBe(
      'highlightTab',
    );
  });
});
