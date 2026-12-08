// @vitest-environment happy-dom
// Every project column is discoverable as a filter, and invalid ranges never reach the URL/API.
import { projectSortKeys } from '@rr/shared';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import i18n from 'i18next';
import '../i18n/index.js';
import { ProjectsList } from './ProjectsList.js';
import { DEFAULT_LIST_VIEW } from './listSearch.js';

vi.mock('../preferences.js', () => ({
  usePreferences: () => ({ preferences: {}, update: vi.fn() }),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: undefined, isPending: true }),
}));
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});

function inputValue(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('every table column can be found in the shared filter panel, including optional columns', () => {
  act(() => root.render(<ProjectsList view={DEFAULT_LIST_VIEW} onView={() => {}} />));
  expect(container.querySelector<HTMLElement>('.task-list-layout__sidebar')!.hidden).toBe(true);
  expect(
    container.querySelector('.list-toolbar .list-search input')!.closest('[hidden]'),
  ).toBeNull();
  expect(
    container.querySelector('.list-toolbar [role="combobox"]')!.closest('[hidden]'),
  ).toBeNull();
  act(() => container.querySelector<HTMLButtonElement>('.filters__expand')!.click());
  const findField = container.querySelector<HTMLInputElement>('.filters__search input')!;
  const fields = [...container.querySelectorAll<HTMLDivElement>('.filters__screen-fields > div')];
  expect(fields).toHaveLength(projectSortKeys.length - 2);
  for (const key of projectSortKeys.filter((key) => key !== 'name' && key !== 'isOpen')) {
    inputValue(findField, i18n.t(`projects.column.${key}`));
    expect(
      fields.some((field) => !field.hidden),
      `No filter for ${key}`,
    ).toBe(true);
  }
});

test('valid ranges reset paging; inverted drafts stay local; Clear removes every project field', () => {
  function List() {
    const [view, setView] = useState({
      ...DEFAULT_LIST_VIEW,
      page: 3,
      fields: JSON.stringify({ numbers: { totalTasks: { min: 2 } } }),
    });
    return (
      <>
        <output>{JSON.stringify(view)}</output>
        <ProjectsList view={view} onView={setView} />
      </>
    );
  }
  act(() => root.render(<List />));
  act(() => container.querySelector<HTMLButtonElement>('.filters__expand')!.click());
  const label = i18n.t('projects.column.totalTasks');
  const upper = container.querySelector<HTMLInputElement>(`input[aria-label="${label}: até"]`)!;
  inputValue(upper, '1');
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(JSON.parse(container.querySelector('output')!.textContent!).page).toBe(3);
  inputValue(upper, '3');
  const view = JSON.parse(container.querySelector('output')!.textContent!);
  expect(view.page).toBe(1);
  expect(JSON.parse(view.fields)).toEqual({ numbers: { totalTasks: { min: 2, max: 3 } } });
  act(() => container.querySelector<HTMLButtonElement>('.filters__clear')!.click());
  expect(JSON.parse(container.querySelector('output')!.textContent!).fields).toBe('');
  expect(container.querySelector('.filters__count')!.textContent).toBe('0 ativos');
});
