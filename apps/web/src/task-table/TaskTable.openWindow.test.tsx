// @vitest-environment happy-dom
// "Abrir em janela" beside each task of Empresa › Tarefas and a project's Tarefas (owner report
// 2026-12-21: the two tables had no button to open a task over the list, as Eu and Equipes have).
import type { TaskTableRow } from '@rr/shared';
import { act, useContext, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { TaskWindowOpenerContext } from '../task/taskOpening.js';
import { TaskTable } from './TaskTable.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: Record<string, unknown>) => {
    const number = (params as { number?: string } | undefined)?.number ?? '';
    return (
      <a href={(to as string).replace('$number', number)} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
}));

// The screen's opener as it is: where a task is open already is taskOpening.ts' own concern.
vi.mock('../task/taskOpening.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../task/taskOpening.js')>();
  return { ...real, useTaskWindowOpener: () => useContext(real.TaskWindowOpenerContext) };
});

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const row = { number: 64368, title: 'API para redefinição de senha' } as TaskTableRow;

function renderTable(openWindow: ((number: number) => void) | null) {
  act(() =>
    root.render(
      <TaskWindowOpenerContext.Provider value={openWindow}>
        <TaskTable
          rows={[row]}
          columns={['number', 'title']}
          sort={{ sort: 'number', direction: 'desc' }}
          onSort={() => {}}
        />
      </TaskWindowOpenerContext.Provider>,
    ),
  );
}

const windowButton = () =>
  container.querySelector<HTMLButtonElement>('[aria-label="Abrir em janela a tarefa 64368"]');

test('each task has "Abrir em janela", which opens that task over the list', () => {
  const openWindow = vi.fn();
  renderTable(openWindow);

  act(() => windowButton()!.click());

  expect(openWindow).toHaveBeenCalledWith(64368);
});

test('a table on a screen with no task window shows no window button', () => {
  renderTable(null);

  expect(windowButton()).toBeNull();
  expect(container.querySelector('.task-table__title-link')!.textContent).toBe(row.title);
});
