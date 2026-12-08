// @vitest-environment happy-dom
// Screen filters belong to the shared sidebar and clear together with its task fields.
import type { TaskTablePage } from '@rr/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { TaskTableList } from '../task-table/TaskTableList.js';
import { DEFAULT_TASKS_VIEW, type TaskTableView } from '../task-table/taskTableView.js';
import { NO_FILTERS } from '../board/filters.js';
import { SearchBox } from '../lists/ListControls.js';
import { SettingsList } from '../settings/SettingsList.js';
import { ScreenFilters } from './ScreenFilters.js';
import { TaskListFilters } from './TaskListFilters.js';

vi.mock('../board/useTaskFilterChoices.js', () => ({
  useTaskFilterChoices: () => ({
    choices: {
      assigneeIds: [{ id: 'ana', name: 'Ana' }],
      creatorIds: [{ id: 'ana', name: 'Ana' }],
    },
  }),
}));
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
  vi.useRealTimers();
});

function expand() {
  act(() => container.querySelector<HTMLButtonElement>('.filters__expand')?.click());
}

function inputValue(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('quick status and search stay outside the collapsed panel; header clear cancels pending search', () => {
  vi.useFakeTimers();
  function Tasks() {
    const [view, setView] = useState<TaskTableView>({
      ...DEFAULT_TASKS_VIEW,
      filter: 'open',
      page: 3,
      fields: JSON.stringify({ ...NO_FILTERS, urgentValues: ['true'] }),
    });
    return (
      <>
        <output>{JSON.stringify(view)}</output>
        <TaskTableList
          view={view}
          onView={setView}
          list={{ data: undefined, isPending: true } as UseQueryResult<TaskTablePage>}
          columns={[]}
          filters={['all', 'open', 'delivered']}
          hasSubtasks={false}
          searchLabel="Buscar tarefas do projeto"
        />
      </>
    );
  }
  act(() => root.render(<Tasks />));
  const search = container.querySelector<HTMLInputElement>(
    'input[aria-label="Buscar tarefas do projeto"]',
  )!;
  expect(search.closest('[hidden]')).toBeNull();
  expect(container.querySelector<HTMLElement>('.task-list-layout__sidebar')!.hidden).toBe(true);
  expand();
  const sidebar = container.querySelector('.filters:not(.filters--collapsed)')!;
  expect(
    container.querySelector('.list-toolbar [role="combobox"]')?.getAttribute('class'),
  ).toBeTruthy();
  expect(sidebar.querySelector('input[aria-label="Buscar tarefas do projeto"]')).toBeNull();
  expect(search).not.toBeNull();
  expect(sidebar.querySelector('.filters__count')!.textContent).toBe('2 ativos');
  inputValue(search, 'pending search');
  const headerClear = sidebar.querySelector<HTMLButtonElement>(
    '.filters__header button[aria-label="Limpar filtros"]',
  );
  expect(headerClear).not.toBeNull();
  act(() => headerClear!.click());
  act(() => vi.advanceTimersByTime(500));
  const view = JSON.parse(container.querySelector('output')!.textContent!);
  expect(view).toMatchObject({ filter: 'all', search: '', fields: '', page: 1 });
  expect(
    container.querySelector<HTMLInputElement>('input[aria-label="Buscar tarefas do projeto"]')!
      .value,
  ).toBe('');
});

test('screen and task list filters start collapsed even when filters are active', () => {
  act(() =>
    root.render(
      <ScreenFilters
        fields={[{ key: 'status', label: 'Situação', active: true, control: <input /> }]}
        onClear={() => {}}
      >
        Conteúdo
      </ScreenFilters>,
    ),
  );
  expect(container.querySelector<HTMLElement>('.task-list-layout__sidebar')!.hidden).toBe(true);
  expect(container.querySelector('.filters--collapsed')).not.toBeNull();
  act(() =>
    root.render(
      <TaskListFilters
        filters={{ ...NO_FILTERS, urgentValues: ['true'] }}
        fields={[{ key: 'status', label: 'Situação', active: true, control: <input /> }]}
        onChange={() => {}}
      >
        Tarefas
      </TaskListFilters>,
    ),
  );
  expect(container.querySelector<HTMLElement>('.task-list-layout__sidebar')!.hidden).toBe(true);
  expect(container.querySelector('.filters--collapsed')).not.toBeNull();
});

test('a URL search change updates the search box and cancels the previous pending text', () => {
  vi.useFakeTimers();
  const onSearch = vi.fn();
  act(() => root.render(<SearchBox label="Buscar" initial="first" onSearch={onSearch} />));
  const search = container.querySelector('input')!;
  inputValue(search, 'pending');
  act(() => root.render(<SearchBox label="Buscar" initial="history" onSearch={onSearch} />));
  act(() => vi.advanceTimersByTime(500));
  expect(search.value).toBe('history');
  expect(onSearch).not.toHaveBeenCalled();
});

test('collapsing and reopening a screen filter preserves a search waiting to be submitted', () => {
  vi.useFakeTimers();
  function Tasks() {
    const [view, setView] = useState<TaskTableView>(DEFAULT_TASKS_VIEW);
    return (
      <TaskTableList
        view={view}
        onView={setView}
        list={{ data: undefined, isPending: true } as UseQueryResult<TaskTablePage>}
        columns={[]}
        filters={['all', 'open', 'delivered']}
        hasSubtasks
        searchLabel="Buscar tarefas"
      />
    );
  }
  act(() => root.render(<Tasks />));
  expand();
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Buscar tarefas"]')!;
  inputValue(search, 'in progress');
  act(() => container.querySelector<HTMLButtonElement>('.filters__collapse')!.click());
  expect(container.querySelector('.task-list-layout__sidebar')!.hasAttribute('hidden')).toBe(true);
  act(() => vi.advanceTimersByTime(500));
  expand();
  expect(container.querySelector('input[aria-label="Buscar tarefas"]')).toBe(search);
  expect(search.value).toBe('in progress');
  expect(container.querySelector('.filters__count')!.textContent).toBe('1 ativo');
  expect(container.querySelectorAll('.list-toolbar [role="combobox"]')).toHaveLength(2);
});

test('settings search and archive toggle stay outside task filters', () => {
  act(() =>
    root.render(
      <SettingsList
        title="Tipos"
        hint="Tipos de tarefa"
        addForm={null}
        items={[
          { id: 'a', name: 'Ativo', archived: false },
          { id: 'b', name: 'Arquivado', archived: true },
        ]}
        isArchived={(item) => item.archived}
        searchText={(item) => [item.name]}
        emptyText="Vazio"
        renderRow={(item) => <li key={item.id}>{item.name}</li>}
      />,
    ),
  );
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Buscar em tipos"]')!;
  expect(search.closest('.filters')).toBeNull();
  expect(search).not.toBeNull();
  expect(container.querySelector('.filters')).toBeNull();
  act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  inputValue(search, 'Arquivado');
  expect(container.querySelector('.settings-list__rows')!.textContent).toBe('Arquivado');
  act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  inputValue(search, '');
  expect(container.querySelector('.settings-list__rows')!.textContent).toBe('Ativo');
  expect(
    container.querySelector<HTMLInputElement>('input[aria-label="Buscar em tipos"]')!.value,
  ).toBe('');
});

test('fixed people fields and unfinished controls stay out of the sidebar and active count', () => {
  act(() =>
    root.render(
      <TaskListFilters
        filters={{ ...NO_FILTERS, assigneeIds: ['ana'] }}
        hiddenFields={['assigneeIds']}
        onChange={() => {}}
      >
        Tasks
      </TaskListFilters>,
    ),
  );
  expect(container.querySelector('.filters__badge')).toBeNull();
  expand();
  expect(container.querySelector('button[aria-label^="Responsável:"]')).toBeNull();
  expect(container.querySelector('button[aria-label^="Criada por:"]')).not.toBeNull();
  expect(container.querySelector('.filters')!.textContent).not.toContain('Revisor');
  expect(container.querySelector('.filters__chips')).toBeNull();
});
