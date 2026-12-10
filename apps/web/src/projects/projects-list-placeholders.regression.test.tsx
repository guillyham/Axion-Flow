// @vitest-environment happy-dom
// Regression (owner, 2026-12-10): Todos os projetos took long to show anything; until the page came
// it said only "Carregando projetos…". Now the table is drawn at once, its headers and grey rows in
// its own columns, until the projects come, as the board, Eu and Equipes do.
import type { ProjectSummaryPage } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { DEFAULT_LIST_VIEW } from './listSearch.js';
import { ProjectsList } from './ProjectsList.js';

const state = vi.hoisted(() => ({ page: undefined as ProjectSummaryPage | undefined }));

vi.mock('../preferences.js', () => ({
  usePreferences: () => ({ preferences: {}, update: vi.fn() }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: unknown }) => <a>{children as string}</a>,
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: (options: { queryKey: readonly unknown[] }) =>
    options.queryKey[1] === 'list'
      ? { data: state.page, isPending: state.page === undefined, isError: false }
      : { data: undefined, isPending: true, isError: false },
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.page = undefined;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render() {
  act(() => root.render(<ProjectsList view={DEFAULT_LIST_VIEW} onView={() => {}} />));
}

test('while the page is on its way the table shows its headers and grey rows, and is busy', () => {
  render();

  const table = container.querySelector('table')!;
  expect(table.getAttribute('aria-busy')).toBe('true');
  const headers = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
  expect(headers).toEqual(expect.arrayContaining(['Nome', 'Atividade', 'Aberto', 'Cliente']));
  const rows = table.querySelectorAll('tbody tr.list-table__row--placeholder');
  expect(rows.length).toBeGreaterThan(5);
  // One grey bar in each column, so the rows keep the table's shape.
  expect(rows[0]!.querySelectorAll('td .skeleton')).toHaveLength(headers.length);
  expect(rows[0]!.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('[role="status"]')!.textContent).toBe('Carregando projetos…');
  expect(container.textContent).not.toContain('Nenhum projeto encontrado.');
});

test('the projects replace the grey rows when they come', () => {
  state.page = { items: [], total: 0, page: 1, pageSize: 24 };
  render();

  const table = container.querySelector('table')!;
  expect(table.getAttribute('aria-busy')).toBeNull();
  expect(table.querySelector('.list-table__row--placeholder')).toBeNull();
  expect(container.textContent).toContain('Nenhum projeto encontrado.');
});
