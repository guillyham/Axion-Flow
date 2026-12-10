// @vitest-environment happy-dom
// Configurações › Log de atividades like Runrun.it's: a table of Usuário, Data, Ação and Descrição,
// newest first, 25 a page with "1–25 de N logs", a sort on Data and filters by person, Ação and
// period, each a new request to the server. Made-up people; requests are mocked.
import type { ActivityLogQuery, ActivityLogResponse, UserResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { ActivityLogTab } from './ActivityLogTab.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: { activityLog: vi.fn(), users: vi.fn() },
}));

const ana = { id: 'u1', name: 'Ana Prado', isActive: true } as UserResponse;

/** A page of `total` entries; its rows say which page they are on. */
function pageOf(query: ActivityLogQuery, total = 30): ActivityLogResponse {
  const first = (query.page - 1) * 25;
  const count = Math.max(0, Math.min(25, total - first));
  return {
    items: Array.from({ length: count }, (_, index) => ({
      id: `e${first + index}`,
      occurredAt: '2026-12-10T02:30:00.000Z',
      actor: index === 0 ? { kind: 'system', name: null } : { kind: 'person', name: 'Ana Prado' },
      action: 'stageCreated',
      description: {
        key: 'stageCreated',
        values: { stage: `Etapa ${first + index}`, board: 'Especificação' },
      },
    })),
    total,
    page: query.page,
    pageSize: 25,
    timeZone: 'America/Sao_Paulo',
  };
}

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.mocked(api.activityLog).mockImplementation(async (query) => pageOf(query));
  vi.mocked(api.users).mockResolvedValue([ana]);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ActivityLogTab />
      </QueryClientProvider>,
    );
  });
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

async function settle() {
  for (let round = 0; round < 3; round += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const headings = () => [...container.querySelectorAll('thead th')].map((th) => th.textContent);
const rows = () => [...container.querySelectorAll('tbody tr')];
const cells = (row: Element) => [...row.querySelectorAll('td')].map((td) => td.textContent);
const lastQuery = () => vi.mocked(api.activityLog).mock.lastCall![0];
const buttonNamed = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === name,
  )!;
const fieldNamed = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[role="combobox"][aria-label^="${label}"]`)!;
const optionNamed = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === name,
  )!;

async function click(element: HTMLElement) {
  await act(async () => element.click());
  await settle();
}

test('the columns are Usuário, Data, Ação and Descrição, newest first', () => {
  expect(headings()).toEqual(['Usuário', 'Data', 'Ação', 'Descrição']);
  expect(container.querySelector('thead th[aria-sort="descending"]')?.textContent).toBe('Data');
  expect(lastQuery()).toEqual({ page: 1, sort: 'newest' });
});

test('a row: who, when in the company time zone, the Ação and the sentence', () => {
  expect(cells(rows()[0]!)).toEqual([
    'Sistema',
    '09/12/2026 23:30',
    'Criação de etapa',
    'Criou a etapa "Etapa 0" no quadro "Especificação"',
  ]);
  expect(cells(rows()[1]!)[0]).toBe('Ana Prado');
});

test('25 a page, "1–25 de 30 logs", and Próxima asks the server for the next', async () => {
  expect(rows()).toHaveLength(25);
  expect(container.textContent).toContain('1–25 de 30 logs');

  await click(buttonNamed('Próxima'));

  expect(lastQuery()).toMatchObject({ page: 2 });
  expect(rows()).toHaveLength(5);
  expect(container.textContent).toContain('26–30 de 30 logs');
});

test('a click on Data turns the order around, from the first page', async () => {
  await click(buttonNamed('Próxima'));
  await click(container.querySelector<HTMLButtonElement>('thead th[aria-sort] button')!);

  expect(lastQuery()).toEqual({ page: 1, sort: 'oldest' });
});

test('filters by Ação and by person go to the server, from the first page', async () => {
  await click(fieldNamed('Ação'));
  await click(optionNamed('Apagar tarefa'));
  expect(lastQuery()).toMatchObject({ page: 1, action: 'taskDeleted' });

  await click(fieldNamed('Pessoa'));
  await click(optionNamed('Ana Prado'));
  expect(lastQuery()).toMatchObject({ action: 'taskDeleted', actor: 'u1' });

  await click(fieldNamed('Pessoa'));
  await click(optionNamed('Sistema'));
  expect(lastQuery()).toMatchObject({ actor: 'system' });
});

test('Ação offers no "Importação do Runrun.it": the log leaves the import out', async () => {
  await click(fieldNamed('Ação'));
  const options = [...document.querySelectorAll('[role="option"]')].map((one) => one.textContent);
  expect(options).toContain('Apagar tarefa');
  expect(options).not.toContain('Importação do Runrun.it');
});

test('the period goes to the server as days', async () => {
  const from = container.querySelector<HTMLInputElement>('input[aria-label="De"]')!;
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(from, '2026-12-01');
    from.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();

  expect(lastQuery()).toMatchObject({ page: 1, from: '2026-12-01' });
});

test('with nothing in the filter, it says so', async () => {
  vi.mocked(api.activityLog).mockImplementation(async (query) => pageOf(query, 0));
  await click(fieldNamed('Ação'));
  await click(optionNamed('Apagar usuário'));

  expect(rows()).toHaveLength(0);
  expect(container.textContent).toContain('Nenhuma atividade neste filtro.');
});
