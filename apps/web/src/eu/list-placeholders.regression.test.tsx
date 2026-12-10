// @vitest-environment happy-dom
// Regression (owner, 2026-12-09): Eu took long to show anything. While its tasks were on their way
// the list said "Nenhuma tarefa aqui." and every sub-tab a 0, as if the person had no tasks. Now
// the screen is drawn at once, with grey rows in the list's own layout and grey counts, until the
// real ones come, as the board and Equipes do.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { EuTabs } from './EuTabs.js';
import { TaskList } from './TaskList.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function show(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(element));
}

test('the list shows grey rows, not "Nenhuma tarefa aqui.", while its tasks are on their way', () => {
  show(
    <TaskList
      label="Tarefas para mim"
      rows={[]}
      ranked
      sortable={false}
      isLoading
      onReorder={() => {}}
    />,
  );

  expect(container.textContent).not.toContain('Nenhuma tarefa aqui.');
  expect(container.querySelectorAll('.eu-row--placeholder').length).toBeGreaterThan(0);
  expect(container.querySelector('[role="list"]')!.getAttribute('aria-busy')).toBe('true');
});

test('an empty list that has come says so, without grey rows', () => {
  show(
    <TaskList
      label="Tarefas para mim"
      rows={[]}
      ranked
      sortable={false}
      isLoading={false}
      onReorder={() => {}}
    />,
  );

  expect(container.textContent).toContain('Nenhuma tarefa aqui.');
  expect(container.querySelector('.eu-row--placeholder')).toBeNull();
});

test('the sub-tabs show a grey count, not 0, until the counts come', () => {
  show(<EuTabs tab="mine" counts={{}} isCounting panelId="panel" onChange={() => {}} />);

  const tasksForMe = container.querySelector('[data-tab="mine"]')!;
  expect(tasksForMe.querySelector('.skeleton')).not.toBeNull();
  expect(tasksForMe.textContent).not.toContain('0');
});
