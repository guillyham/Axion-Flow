// @vitest-environment happy-dom
// The task's ⋯ menu, one list on a board card and in the task screen (owner, 2026-12-09):
// Abrir em janela, Criar a partir desta, Copiar link, Apagar. No Clonar and no Entregar tarefa
// (the task screen has its Entregar button; a card is delivered by moving it). Criar a partir desta
// needs the "criar tarefas" switch; Apagar shows where the server says the person may delete this
// very task (`canDelete`, Excluir tarefas at its reach).
import type { TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { CardMenu } from './CardMenu.js';

// "Abrir em janela" navigates; nothing here follows it.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const TASK = {
  number: 7,
  boardId: 'board-1',
  stageId: 'Trabalhando',
  canOpenBoard: true,
  canDelete: true,
} as TaskResponse;

function showMenu({
  permissions = ['tasks.create', 'tasks.delete'],
  task = TASK,
}: { permissions?: string[]; task?: TaskResponse } = {}) {
  const client = new QueryClient();
  client.setQueryData(keys.me, {
    id: 'user-ana',
    profile: { isAdministrator: false, permissions },
  } as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <CardMenu task={task} />
      </QueryClientProvider>,
    ),
  );
  act(() => container!.querySelector<HTMLButtonElement>('.card-menu__button')!.click());
}

const items = () =>
  [...container!.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
    (item) => item.textContent,
  );

it('lists Abrir em janela, Criar a partir desta, Copiar link, Compartilhar tarefa and Apagar, in that order', () => {
  showMenu();
  expect(items()).toEqual([
    'Abrir em janela',
    'Criar a partir desta',
    'Copiar link',
    'Compartilhar tarefa',
    'Apagar',
  ]);
});

it('Copiar link copies the task’s address and closes the menu', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  showMenu();

  const copy = [...container!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === 'Copiar link',
  )!;
  await act(async () => copy.click());

  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/tasks/7`);
  expect(container!.querySelector('[role="menu"]')).toBeNull();
});

it('without the switch to create tasks there is no Criar a partir desta', () => {
  showMenu({ permissions: ['tasks.delete'] });
  expect(items()).toEqual(['Abrir em janela', 'Copiar link', 'Compartilhar tarefa', 'Apagar']);
});

it('a task beyond the reach of Excluir tarefas has no Apagar, even with the switch on', () => {
  showMenu({ task: { ...TASK, canDelete: false } });
  expect(items()).toEqual([
    'Abrir em janela',
    'Criar a partir desta',
    'Copiar link',
    'Compartilhar tarefa',
  ]);
});

it('someone who sees the task only as a follower has no Abrir em janela: it opens over the board', () => {
  showMenu({ task: { ...TASK, canOpenBoard: false, canDelete: false } });
  expect(items()).toEqual(['Criar a partir desta', 'Copiar link', 'Compartilhar tarefa']);
});
